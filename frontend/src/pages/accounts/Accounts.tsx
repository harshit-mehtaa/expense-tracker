import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Building2, CalendarClock, CreditCard, Eye, EyeOff, FileText, Landmark, Lock, Pencil,
  Plus, RefreshCw, Trash2, TrendingUp, Wallet, type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatTile } from '@/components/shared/StatTile';
import { EmptyState } from '@/components/shared/EmptyState';
import { ActionsMenu, type MenuAction } from '@/components/accounts/ActionsMenu';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { ACCOUNT_TYPE_LABELS } from '@/lib/accountFormat';
import { nextOccurrence } from '@/lib/dateFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { daysUntil, fdValueOn } from '@/lib/depositMaths';
import { BalanceFromStatement } from '@/components/accounts/BalanceFromStatement';
import { balanceWarning } from '@/lib/accountWarnings';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTabs, tabPanelProps, usePanelId, type PageTab } from '@/components/shared/PageTabs';
import { DepositsPanel, DepositCard, heldFD, useDeposits } from './Deposits';
import { AccountDialog, BANK_TYPES, CARD_TYPES } from './AccountDialog';
import { MASKED, dayMonth, ordinal, rupees } from './display';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { AccountCardShell } from './AccountCardShell';
import { invalidateNetWorth } from '@/lib/queryInvalidation';
import { ModalScope } from '@/hooks/useModal';

const RETIREMENT_TYPES = ['EPF', 'PPF'];
const SAVINGS_TYPES = [...RETIREMENT_TYPES, 'DEMAT'];

/** The tinted icon tile on each card: what kind of money this is, at a glance. */
const TYPE_TILES: Record<string, { icon: LucideIcon; tone: string }> = {
  SAVINGS: { icon: Landmark, tone: 'bg-info/[0.12] text-info-ink' },
  CURRENT: { icon: Landmark, tone: 'bg-info/[0.12] text-info-ink' },
  NRE: { icon: Landmark, tone: 'bg-info/[0.12] text-info-ink' },
  NRO: { icon: Landmark, tone: 'bg-info/[0.12] text-info-ink' },
  SALARY: { icon: Landmark, tone: 'bg-success/[0.12] text-success-ink' },
  CASH: { icon: Wallet, tone: 'bg-success/[0.12] text-success-ink' },
  CREDIT_CARD: { icon: CreditCard, tone: 'bg-violet/[0.12] text-violet-ink' },
  DEBIT_CARD: { icon: CreditCard, tone: 'bg-violet/[0.12] text-violet-ink' },
  PREPAID_CARD: { icon: CreditCard, tone: 'bg-violet/[0.12] text-violet-ink' },
  EPF: { icon: Lock, tone: 'bg-caution/[0.15] text-caution-ink' },
  PPF: { icon: Lock, tone: 'bg-caution/[0.15] text-caution-ink' },
  DEMAT: { icon: TrendingUp, tone: 'bg-warning/[0.13] text-warning-ink' },
};

const LABELLED_SELECT = 'flex h-11 items-center gap-1.5 rounded-xl border border-border-strong bg-card pl-3 pr-2 text-sm focus-within:ring-2 focus-within:ring-ring';
const SELECT = 'h-full cursor-pointer bg-transparent pr-1 font-semibold focus:outline-none';

function useAccounts(viewUserId?: string) {
  return useQuery({
    queryKey: ['accounts', viewUserId],
    queryFn: () =>
      api.get<{ data: any[] }>('/accounts', { params: viewUserId ? { userId: viewUserId } : {} }).then((r) => r.data.data),
  });
}

// The backend validates the opening-balance date against the IST calendar day
// (getISTDateBoundary), not UTC — new Date().toISOString() would block "today" for
// roughly 00:00-05:30 IST, since the UTC date is still "yesterday" in that window.
function todayInIST(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

const balanceOf = (account: any) => Number(account.currentBalance);
/** What a credit card owes: its balance below zero, as a positive amount. */
const owedOn = (account: any) => Math.max(-balanceOf(account), 0);

type AccountsTab = 'accounts' | 'deposits';
const ACCOUNT_TABS: readonly PageTab<AccountsTab>[] = [
  { id: 'accounts', label: 'Accounts' },
  { id: 'deposits', label: 'Fixed & recurring deposits' },
];

export default function AccountsPage() {
  const qc = useQueryClient();
  const [dialogAccount, setDialogAccount] = useState<any | null | undefined>(undefined);
  const [addingDeposit, setAddingDeposit] = useState(false);
  const [maskedBalances, setMaskedBalances] = useState(true);
  const { hidden: amountsHiddenEverywhere } = useHideAmounts();
  const [visibleAccountNumbers, setVisibleAccountNumbers] = useState<Set<string>>(() => new Set());
  const [visibleIfscCodes, setVisibleIfscCodes] = useState<Set<string>>(() => new Set());
  const [reconciling, setReconciling] = useState<any>(null);
  const [reconcileBalance, setReconcileBalance] = useState('');
  const [reconcileNote, setReconcileNote] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');

  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  // ?tab=deposits opens Fixed & recurring deposits (it used to be FD/RD on Investments).
  const [searchParams, setSearchParams] = useSearchParams();
  const panelId = usePanelId();
  const tab: AccountsTab = searchParams.get('tab') === 'deposits' ? 'deposits' : 'accounts';
  // Both tabs show deposits: the Accounts tab totals them and lists the running ones.
  const deposits = useDeposits(viewUserId);
  const setTab = (next: AccountsTab) => setSearchParams((prev) => {
    const params = new URLSearchParams(prev);
    if (next === 'accounts') params.delete('tab');
    else params.set('tab', next);
    return params;
  }, { replace: true });

  const { data: accounts = [], isLoading } = useAccounts(viewUserId);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/accounts/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['accounts'] }); invalidateNetWorth(qc); },
  });

  const reconcileMutation = useMutation({
    mutationFn: ({ id, actualBalance, note }: { id: string; actualBalance: number; note?: string }) =>
      api.post(`/accounts/${id}/reconcile`, { actualBalance, note }),
    onSuccess: () => {
      // Reconciling can move money, same as any other transaction mutation.
      invalidateTransactionMutationCaches(qc);
      setReconciling(null);
      setReconcileBalance('');
      setReconcileNote('');
    },
  });

  const [settingAnchor, setSettingAnchor] = useState<any>(null);
  const [anchorBalance, setAnchorBalance] = useState('');
  const [anchorDate, setAnchorDate] = useState('');
  const [anchorIsCreditBalance, setAnchorIsCreditBalance] = useState(false);
  const [statementAccount, setStatementAccount] = useState<any>(null);
  const [anchorResult, setAnchorResult] = useState<{ supersededTransactionCount: number } | null>(null);

  const openingBalanceMutation = useMutation({
    mutationFn: ({ id, openingBalance, openingBalanceDate }: { id: string; openingBalance: number | null; openingBalanceDate: string | null }) =>
      api.put(`/accounts/${id}/opening-balance`, { openingBalance, openingBalanceDate }),
    onSuccess: (res: any) => {
      invalidateTransactionMutationCaches(qc);
      // Stay open and show the result rather than closing immediately — same-day
      // supersession is a non-obvious rule (DQ10), so the user should see how many
      // transactions were affected before dismissing, not find out later on Dashboard.
      setAnchorResult({ supersededTransactionCount: res?.data?.data?.supersededTransactionCount ?? 0 });
    },
  });

  function closeAnchorDialog() {
    setSettingAnchor(null);
    setAnchorBalance('');
    setAnchorDate('');
    setAnchorIsCreditBalance(false);
    setAnchorResult(null);
    openingBalanceMutation.reset();
  }

  function openAnchorDialog(account: any) {
    setSettingAnchor(account);
    setAnchorBalance(account.openingBalance !== null && account.openingBalance !== undefined ? String(Math.abs(Number(account.openingBalance))) : '');
    setAnchorDate(account.openingBalanceDate ? String(account.openingBalanceDate).slice(0, 10) : '');
    setAnchorIsCreditBalance(account.accountType === 'CREDIT_CARD' && Number(account.openingBalance ?? 0) > 0);
  }

  function toggleIn(setter: typeof setVisibleAccountNumbers, accountId: string) {
    setter((current) => {
      const next = new Set(current);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  }

  // ── Who owns what ───────────────────────────────────────────────────────────
  const memberById = new Map(members.map((m) => [m.id, m]));
  function ownerOf(item: { userId?: string; userName?: string; userColorTag?: string | null }) {
    const member = item.userId ? memberById.get(item.userId) : undefined;
    const name = item.userName || member?.name;
    return name ? { name, color: item.userColorTag ?? member?.colorTag ?? null } : null;
  }

  // ── Totals: every open account and running deposit, whatever the filters ─────
  const open = accounts.filter((a: any) => a.isActive !== false);
  const sum = (list: any[], f: (a: any) => number) => list.reduce((s, a) => s + f(a), 0);
  const cashInBank = sum(open.filter((a: any) => BANK_TYPES.includes(a.accountType)), balanceOf);
  const creditCards = open.filter((a: any) => a.accountType === 'CREDIT_CARD');
  const cardDues = sum(creditCards, owedOn);
  const cardsOwing = creditCards.filter((a: any) => owedOn(a) > 0).length;
  const cardCredit = sum(creditCards, (a) => Math.max(balanceOf(a), 0));
  const retirement = sum(open.filter((a: any) => RETIREMENT_TYPES.includes(a.accountType)), balanceOf);
  const now = new Date();
  const runningFDs = deposits.fds.filter((fd) => fd.status === 'ACTIVE');
  const runningRDs = deposits.rds.filter((rd) => rd.status === 'ACTIVE');
  const fdNow = sum(runningFDs, (fd) => fdValueOn(heldFD(fd), now));
  const rdNow = sum(runningRDs, (rd) => Number(rd.totalDeposited));

  // ── Filters: narrow the cards, not the totals ────────────────────────────────
  const typeOptions = Object.entries(ACCOUNT_TYPE_LABELS);
  // No status filter: GET /accounts only returns open accounts (closing is a soft delete),
  // so a "Closed" option could never show anything.
  const visible = accounts.filter((a: any) => typeFilter === 'all' || a.accountType === typeFilter);
  const filtersActive = typeFilter !== 'all';
  const clearFilters = () => setTypeFilter('all');
  const bankAccounts = visible.filter((a: any) => BANK_TYPES.includes(a.accountType));
  const cardAccounts = visible.filter((a: any) => CARD_TYPES.includes(a.accountType));
  const savingsAccounts = visible.filter((a: any) => SAVINGS_TYPES.includes(a.accountType));
  // Deposits aren't an account type, so a type filter hides them.
  const showDeposits = typeFilter === 'all';
  const depositCount = showDeposits ? runningFDs.length + runningRDs.length : 0;

  const owners = new Set(accounts.map((a: any) => a.userId).filter(Boolean));
  const viewedName = viewUserId ? memberById.get(viewUserId)?.name ?? 'Member' : null;
  const accountsEyebrow = `${accounts.length} account${accounts.length === 1 ? '' : 's'}`
    + (isViewingFamilyWide ? ` across ${owners.size} family member${owners.size === 1 ? '' : 's'}` : viewedName ? ` · ${viewedName}` : '');
  const depositsEyebrow = `${deposits.fds.length} fixed deposit${deposits.fds.length === 1 ? '' : 's'} · ${deposits.rds.length} recurring deposit${deposits.rds.length === 1 ? '' : 's'}`
    + (viewedName ? ` · ${viewedName}` : '');

  const money = (amount: number, className?: string) => (
    <span className={cn(!maskedBalances && className)}>{maskedBalances ? MASKED : rupees(amount)}</span>
  );

  // ── One card ────────────────────────────────────────────────────────────────
  function actionsFor(account: any): MenuAction[] {
    const actions: MenuAction[] = [
      { label: 'Reconcile balance', icon: RefreshCw, onSelect: () => { setReconciling(account); setReconcileBalance(String(balanceOf(account))); setReconcileNote(''); } },
      { label: 'Set opening balance', icon: CalendarClock, onSelect: () => openAnchorDialog(account) },
    ];
    if (!account.isCashAccount) {
      actions.push({ label: 'Set balance from statement', icon: FileText, onSelect: () => setStatementAccount(account) });
    }
    if (account.accountNumber) {
      const shown = visibleAccountNumbers.has(account.id);
      const what = CARD_TYPES.includes(account.accountType) ? 'card number' : 'account number';
      actions.push({ label: `${shown ? 'Hide' : 'Show'} ${what}`, icon: shown ? EyeOff : Eye, onSelect: () => toggleIn(setVisibleAccountNumbers, account.id) });
    }
    if (account.ifscCode) {
      const shown = visibleIfscCodes.has(account.id);
      actions.push({ label: `${shown ? 'Hide' : 'Show'} IFSC code`, icon: shown ? EyeOff : Eye, onSelect: () => toggleIn(setVisibleIfscCodes, account.id) });
    }
    // The cash wallet is system-managed: one per person, never edited or removed by hand.
    if (!account.isCashAccount) {
      actions.push(
        { label: 'Edit account', icon: Pencil, onSelect: () => setDialogAccount(account) },
        { label: 'Delete account', icon: Trash2, destructive: true, onSelect: () => deleteMutation.mutate(account.id) },
      );
    }
    return actions;
  }

  /** "••4021", or the whole number once revealed. */
  function numberText(account: any): string | null {
    if (visibleAccountNumbers.has(account.id) && account.accountNumber) return account.accountNumber;
    return account.accountNumberLast4 ? `••${account.accountNumberLast4}` : null;
  }

  function ifscText(account: any): string | null {
    if (visibleIfscCodes.has(account.id) && account.ifscCode) return `IFSC ${account.ifscCode}`;
    if (account.ifscCode) return `IFSC ••${account.ifscCode.slice(-4)}`;
    if (account.ifscPrefix) return `IFSC ${account.ifscPrefix}••`;
    return null;
  }

  function renderBalanceWarning(account: any) {
    // A warning about a hidden figure would reveal it; the eye toggle brings it back.
    if (maskedBalances) return null;
    const warning = balanceWarning(account);
    if (!warning) return null;
    return (
      <div role="note" aria-label="Balance check" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-2.5 text-xs">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-ink" aria-hidden="true" />
        <div className="space-y-1.5">
          <p>{warning.message}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => (warning.fixWithStatement ? setStatementAccount(account) : openAnchorDialog(account))}
          >
            {warning.fixWithStatement ? 'Set balance from statement' : 'Check opening balance'}
          </Button>
        </div>
      </div>
    );
  }

  function renderAccountCard(account: any) {
    const type = account.accountType;
    const typeLabel = ACCOUNT_TYPE_LABELS[type] ?? type;
    const isRetirementOrDemat = SAVINGS_TYPES.includes(type);
    const name = isRetirementOrDemat ? typeLabel : account.bankName;
    const number = numberText(account);
    const sub = isRetirementOrDemat
      ? [type === 'DEMAT' ? 'Stocks' : 'Retirement', `${account.bankName}${number ? ` ${number}` : ''}`]
      : [type === 'CREDIT_CARD' ? 'Credit card' : typeLabel, number];
    const balance = balanceOf(account);

    let body: ReactNode = null;
    let subline: ReactNode;
    let figure: ReactNode = money(balance, balance < 0 ? 'text-danger-ink' : undefined);

    if (type === 'CREDIT_CARD') {
      const owed = owedOn(account);
      const limit = Number(account.creditLimit) || 0;
      const used = limit > 0 ? (owed / limit) * 100 : 0;
      const due = account.paymentDueDay ? nextOccurrence(Number(account.paymentDueDay)) : null;
      const dueSoon = due !== null && owed > 0 && daysUntil(due, now) <= 14;
      figure = balance > 0
        ? <>{money(balance, 'text-success-ink')}{!maskedBalances && <span className="ml-2 text-sm font-semibold text-success-ink">credit</span>}</>
        : money(owed);
      body = (
        <>
          {limit > 0 ? (
            <div className="flex flex-col gap-1.5">
              {/* How much of the limit is used would give the hidden balance away. */}
              {!maskedBalances && (
                <div className="h-2 rounded-full bg-track" aria-hidden="true">
                  <div className="h-2 rounded-full bg-violet" style={{ width: `${Math.min(used, 100)}%` }} />
                </div>
              )}
              <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                <span>{maskedBalances ? '' : `${Math.round(used)}% used`}</span>
                <span>Limit {rupees(limit)}</span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No credit limit saved</p>
          )}
          {due && (
            <div className="flex flex-wrap gap-2">
              <span className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold',
                dueSoon ? 'bg-warning/[0.13] text-warning-ink' : 'bg-muted text-muted-foreground',
              )}>
                {dueSoon && <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />}
                Due {dayMonth(due)}
              </span>
            </div>
          )}
        </>
      );
      const start = account.billingCycleStartDay;
      const end = account.billingCycleEndDay;
      subline = start && end
        ? `Cycle ${ordinal(start)} → ${ordinal(end)}`
        : end ? `Statement on the ${ordinal(end)}` : 'Billing cycle not set';
    } else if (BANK_TYPES.includes(type)) {
      const parts = [account.upiId ? `UPI ${account.upiId}` : null, ifscText(account)].filter(Boolean);
      subline = account.isCashAccount ? 'Cash in hand' : parts.length > 0 ? parts.join(' · ') : 'No UPI or IFSC saved';
    } else if (type === 'DEMAT') {
      subline = <Link to="/investments" className="font-semibold text-primary-text hover:underline">See holdings in Investments</Link>;
    }

    const tile = TYPE_TILES[type] ?? TYPE_TILES.SAVINGS;
    return (
      <AccountCardShell
        key={account.id}
        icon={tile.icon}
        tone={tile.tone}
        name={name}
        sub={sub.filter(Boolean).join(' · ')}
        owner={ownerOf(account)}
        menu={<ActionsMenu label={`Actions for ${name}`} actions={actionsFor(account)} />}
        figure={figure}
        closed={account.isActive === false}
      >
        {body}
        {renderBalanceWarning(account)}
        {subline && <p className="text-xs text-muted-foreground">{subline}</p>}
      </AccountCardShell>
    );
  }

  const section = (title: string, count: number, children: ReactNode, wide = false) => count > 0 && (
    <section aria-label={title} className="flex flex-col gap-3.5">
      <h2 className="eyebrow">{title}</h2>
      <div className={cn('grid gap-4', wide ? 'lg:grid-cols-2' : 'md:grid-cols-2 xl:grid-cols-3')}>{children}</div>
    </section>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={tab === 'deposits' ? depositsEyebrow : accountsEyebrow}
        title="Accounts & deposits"
        actions={tab === 'accounts' ? <>
          {/* The page's own eye, for balances only. While the header's eye hides every
              amount it has nothing to show, so it steps aside: one eye, not two. */}
          {!amountsHiddenEverywhere && <button
            type="button"
            onClick={() => setMaskedBalances(!maskedBalances)}
            aria-label={maskedBalances ? 'Show balances' : 'Hide balances'}
            title={maskedBalances ? 'Show balances' : 'Hide balances'}
            className="flex h-11 w-11 flex-none items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {maskedBalances
              ? <Eye className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
              : <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />}
          </button>}
          {/* Anyone can add: an admin viewing the whole family picks whose it is in the form. */}
          <Button className="h-11 px-[18px]" onClick={() => setDialogAccount(null)}>
            <Plus className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" /> Add account
          </Button>
        </> : (
          <Button className="h-11 px-[18px]" onClick={() => setAddingDeposit(true)}>
            <Plus className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" /> Add deposit
          </Button>
        )}
      />

      <PageTabs label="Accounts and deposits sections" tabs={ACCOUNT_TABS} value={tab} onChange={setTab} panelId={panelId} />

      <div {...tabPanelProps(panelId, tab)} className="space-y-5">
        {tab === 'deposits' && (
          <DepositsPanel
            viewUserId={viewUserId}
            isViewingFamilyWide={isViewingFamilyWide}
            adding={addingDeposit}
            onAddingChange={setAddingDeposit}
          />
        )}

        {tab === 'accounts' && (isLoading ? (
          <div className="py-12 text-center text-muted-foreground">Loading accounts…</div>
        ) : accounts.length === 0 && depositCount === 0 ? (
          <div data-card="" className="rounded-3xl border border-border bg-card">
            <EmptyState
              icon={Building2}
              title="No accounts added yet"
              description="Add savings, salary, card, PPF or demat accounts to see what sits where."
              actionLabel="Add account"
              onAction={() => setDialogAccount(null)}
            />
          </div>
        ) : (<>
          <div role="group" aria-label="Account filters" data-card="" className="flex flex-wrap items-center gap-2 rounded-[18px] border border-border bg-card p-2.5">
            <label className={LABELLED_SELECT}>
              <span className="text-muted-foreground" aria-hidden="true">Type</span>
              <select aria-label="Type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={SELECT}>
                <option value="all">All types</option>
                {typeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button
              type="button"
              onClick={clearFilters}
              disabled={!filtersActive}
              className="ml-auto h-11 px-2 text-sm font-semibold text-primary-text hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
            >
              Clear
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Cash in bank" dot="bg-info" value={money(cashInBank)} />
            <StatTile
              label="Card dues"
              dot="bg-violet"
              value={money(cardDues)}
              note={creditCards.length === 0 ? 'No credit cards' : <>
                {cardsOwing === 0 ? 'Nothing owed' : `${cardsOwing} card${cardsOwing === 1 ? '' : 's'} with a balance due`}
                {!maskedBalances && cardCredit > 0 && <span className="text-success-ink"> · {rupees(cardCredit)} in credit</span>}
              </>}
            />
            <StatTile
              label="Fixed deposits"
              dot="bg-cyan"
              value={money(fdNow + rdNow)}
              note={runningRDs.length > 0 && !maskedBalances ? `FDs ${rupees(fdNow)} · RDs ${rupees(rdNow)}` : undefined}
            />
            <StatTile label="EPF & PPF" dot="bg-caution" value={money(retirement)} />
          </div>

          {bankAccounts.length + cardAccounts.length + savingsAccounts.length + depositCount === 0 ? (
            <div data-card="" className="rounded-3xl border border-border bg-card py-10 text-center">
              <p className="font-medium">No accounts match these filters.</p>
              <Button variant="outline" className="mt-3" onClick={clearFilters}>Clear filters</Button>
            </div>
          ) : (<>
            {section('Bank accounts', bankAccounts.length, bankAccounts.map(renderAccountCard))}
            {section(
              cardAccounts.every((a: any) => a.accountType === 'CREDIT_CARD') ? 'Credit cards' : 'Cards',
              cardAccounts.length,
              cardAccounts.map(renderAccountCard),
              true,
            )}
            {section('Deposits, retirement & demat', depositCount + savingsAccounts.length, <>
              {showDeposits && runningFDs.map((fd) => (
                <DepositCard key={fd.id} kind="FD" deposit={fd} owner={ownerOf(fd as any)} masked={maskedBalances} now={now} />
              ))}
              {showDeposits && runningRDs.map((rd) => (
                <DepositCard key={rd.id} kind="RD" deposit={rd} owner={ownerOf(rd as any)} masked={maskedBalances} now={now} />
              ))}
              {savingsAccounts.map(renderAccountCard)}
            </>)}
          </>)}
        </>))}
      </div>

      {/* Set balance from statement */}
      {statementAccount && (
        <ModalScope onClose={() => setStatementAccount(null)}>
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="statement-balance-title" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
              <h2 id="statement-balance-title" className="text-xl font-semibold">Set balance from statement</h2>
              <p className="text-sm text-muted-foreground">
                {statementAccount.bankName} {statementAccount.accountNumberLast4 ? `•••• ${statementAccount.accountNumberLast4}` : ''}
              </p>
              <BalanceFromStatement account={statementAccount} />
              <div className="flex justify-end pt-2">
                <Button variant="outline" onClick={() => setStatementAccount(null)}>Close</Button>
              </div>
            </div>
          </div>
        </ModalScope>
      )}

      {/* Reconcile Modal */}
      {reconciling && (
        <ModalScope onClose={() => { setReconciling(null); setReconcileBalance(''); setReconcileNote(''); }}>
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="reconcile-title" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
              <h2 id="reconcile-title" className="text-xl font-semibold">Reconcile Balance</h2>
              <p className="text-sm text-muted-foreground">
                {reconciling.bankName} {reconciling.accountNumberLast4 ? `•••• ${reconciling.accountNumberLast4}` : ''}
              </p>
              <div className="space-y-1">
                <Label htmlFor="reconcile-balance" required>Actual Balance (₹)</Label>
                <Input
                  id="reconcile-balance"
                  type="number"
                  step="0.01"
                  value={reconcileBalance}
                  onChange={(e) => setReconcileBalance(e.target.value)}
                  placeholder="Enter your actual bank balance"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="reconcile-note">Note (optional)</Label>
                <Input
                  id="reconcile-note"
                  value={reconcileNote}
                  onChange={(e) => setReconcileNote(e.target.value)}
                  placeholder="e.g. Monthly bank statement check"
                />
              </div>
              {reconcileMutation.isError && (
                <p className="text-sm text-destructive">
                  {(reconcileMutation.error as any)?.response?.data?.message ?? 'Reconciliation failed'}
                </p>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <Button
                  variant="outline"
                  onClick={() => { setReconciling(null); setReconcileBalance(''); setReconcileNote(''); }}
                >
                  Cancel
                </Button>
                <Button
                  onClick={() => reconcileMutation.mutate({
                    id: reconciling.id,
                    actualBalance: parseFloat(reconcileBalance),
                    note: reconcileNote || undefined,
                  })}
                  disabled={reconcileMutation.isPending || !reconcileBalance || isNaN(parseFloat(reconcileBalance))}
                >
                  {reconcileMutation.isPending ? 'Reconciling…' : 'Reconcile'}
                </Button>
              </div>
            </div>
          </div>
        </ModalScope>
      )}

      {/* Opening Balance Modal */}
      {settingAnchor && (
        <ModalScope onClose={closeAnchorDialog}>
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="opening-balance-title" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
              <h2 id="opening-balance-title" className="text-xl font-semibold">Opening Balance</h2>
              <p className="text-sm text-muted-foreground">
                {settingAnchor.bankName} {settingAnchor.accountNumberLast4 ? `•••• ${settingAnchor.accountNumberLast4}` : ''}
              </p>
              {anchorResult ? (
                <>
                  <p className="text-sm">
                    Balance updated.
                    {anchorResult.supersededTransactionCount > 0 ? (
                      <> {anchorResult.supersededTransactionCount} transaction{anchorResult.supersededTransactionCount === 1 ? '' : 's'} dated on or
                      before this date {anchorResult.supersededTransactionCount === 1 ? 'is' : 'are'} now excluded from this account's
                      balance (still visible in your transaction list).</>
                    ) : ' No existing transactions were affected.'}
                  </p>
                  <div className="flex justify-end pt-2">
                    <Button onClick={closeAnchorDialog}>Done</Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Assert what this account's balance was at the end of a specific date. Every
                    transaction dated on or before that date will be excluded from the balance
                    going forward (they stay visible everywhere else).
                  </p>
                  <div className="space-y-1">
                    <Label htmlFor="opening-balance-amount" required>Balance as of that date (₹)</Label>
                    <Input
                      id="opening-balance-amount"
                      type="number"
                      step="0.01"
                      value={anchorBalance}
                      onChange={(e) => setAnchorBalance(e.target.value)}
                      placeholder="e.g. 50000"
                    />
                  </div>
                  {settingAnchor.accountType === 'CREDIT_CARD' && (
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={anchorIsCreditBalance}
                        onChange={(e) => setAnchorIsCreditBalance(e.target.checked)}
                      />
                      This is a credit balance (card owed you money), not an amount you owed
                    </label>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="opening-balance-date" required>As of date</Label>
                    <Input
                      id="opening-balance-date"
                      type="date"
                      value={anchorDate}
                      max={todayInIST()}
                      onChange={(e) => setAnchorDate(e.target.value)}
                    />
                  </div>
                  {openingBalanceMutation.isError && (
                    <p className="text-sm text-destructive">
                      {(openingBalanceMutation.error as any)?.response?.data?.message ?? 'Failed to set opening balance'}
                    </p>
                  )}
                  <div className="flex justify-between gap-3 pt-2">
                    {settingAnchor.openingBalanceDate && (
                      <Button
                        type="button"
                        variant="outline"
                        className="text-destructive"
                        onClick={() => {
                          if (!window.confirm(
                            "Clearing recomputes this account's balance from its FULL transaction history — "
                            + 'if that history predates this app, the result may look wrong. Continue?',
                          )) return;
                          openingBalanceMutation.mutate({ id: settingAnchor.id, openingBalance: null, openingBalanceDate: null });
                        }}
                        disabled={openingBalanceMutation.isPending}
                      >
                        Clear anchor
                      </Button>
                    )}
                    <div className="flex flex-1 justify-end gap-3">
                      <Button type="button" variant="outline" onClick={closeAnchorDialog}>Cancel</Button>
                      <Button
                        onClick={() => openingBalanceMutation.mutate({
                          id: settingAnchor.id,
                          openingBalance: settingAnchor.accountType === 'CREDIT_CARD'
                            ? (anchorIsCreditBalance ? 1 : -1) * Math.abs(parseFloat(anchorBalance))
                            : parseFloat(anchorBalance),
                          openingBalanceDate: anchorDate,
                        })}
                        disabled={openingBalanceMutation.isPending || !anchorBalance || isNaN(parseFloat(anchorBalance)) || !anchorDate}
                      >
                        {openingBalanceMutation.isPending ? 'Saving…' : 'Set Balance'}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </ModalScope>
      )}

      {dialogAccount !== undefined && (
        <AccountDialog account={dialogAccount} onClose={() => setDialogAccount(undefined)} />
      )}
    </div>
  );
}
