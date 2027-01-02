import { useState, useMemo, useId } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Landmark, Trash2, Pencil, X } from 'lucide-react';
import { loansApi, type Loan, type AmortizationRow, type LoanRateChange, type RateChangeAdjust } from '@/api/loans';
import { fetchNetWorthStatement } from '@/api/dashboard';
import { formatINRWhole } from '@/lib/indianFormat';
import { formatDate } from '@/lib/dateFormat';
import {
  CURRENT_PAYOFF_MONTHS, amortise, amortiseSettled, emisDue, monthYear, nextEmiDate, ordinal,
  principalRepaidPct, scheduleAfterPrepayment, scheduleAfterRateChange, simulateRateChange,
  startingSimulatedRate, upcomingEmiDates, type PrepaymentMode,
} from '@/lib/loanMaths';
import { cn } from '@/lib/utils';
import { invalidateNetWorth, invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { StatTile } from '@/components/shared/StatTile';
import { Pill } from '@/components/shared/Pill';
import { Segmented } from '@/components/shared/Segmented';
import { SectionHead } from '@/components/shared/SectionHead';
import { MRow, TableWrap, Th, Td } from '@/components/shared/MRow';
import { Card, CardHead } from '@/components/ui/card';
import { IconButton, SmallButton } from '@/components/ui/button';
import { compactRupees } from '@/components/investments/parts';
import {
  failedRateChanges, firstEmiOf, loanLook, loanName, loanSubline, loanTitle, localDay,
  pendingRateChange, rateTypeChip, spreadChip,
} from '@/components/loans/loanDisplay';
import { PrepaymentPlanner, startingPrepayment } from '@/components/loans/PrepaymentPlanner';
import { RateChangeSimulator } from '@/components/loans/RateChangeSimulator';
import { InterestByYear } from '@/components/loans/InterestByYear';
import { RateHistory } from '@/components/loans/RateHistory';
import { NextEmisCard } from '@/components/loans/ScheduleCards';
import { ScheduleDialog } from '@/components/loans/ScheduleDialog';
import { RecordPrepaymentDialog } from '@/components/loans/RecordPrepaymentDialog';
import { RecordRateChangeDialog } from '@/components/loans/RecordRateChangeDialog';
import { LoanFormDialog } from '@/components/loans/LoanFormDialog';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SIMULATOR_TABS = [
  { value: 'prepayment', label: 'Prepayment' },
  { value: 'rate', label: 'Rate change' },
] as const;

/** Whole months between two dates — display-only rounding, not the financial math
 *  computeEmi/deriveEndDate own. "About 3 months early" tolerates a day of imprecision;
 *  what you actually owe never does. */
function monthsEarly(closedAt: string, endDate: string): number {
  const closed = new Date(closedAt);
  const end = new Date(endDate);
  let months = (end.getFullYear() - closed.getFullYear()) * 12 + (end.getMonth() - closed.getMonth());
  if (end.getDate() < closed.getDate()) months -= 1;
  return Math.max(months, 0);
}

/** "Closed · 3 months early", or just "Closed" when it ran its course. closedAt is set
 *  only by a prepayment reaching 0, so a loan merely near its end date is never "closed". */
function closedLabel(loan: Loan): string {
  const early = loan.closedAt ? monthsEarly(loan.closedAt, loan.endDate) : 0;
  return early > 0 ? `Closed · ${early} month${early === 1 ? '' : 's'} early` : 'Closed';
}

/** What this view counts of a loan: the user's share, or the whole loan without owner rows. */
const outstandingShare = (l: Loan) => l.outstandingBalanceShare ?? l.outstandingBalance;
const emiShare = (l: Loan) => l.emiAmountShare ?? l.emiAmount;

/** The next EMI still to pay: the first one if it has not come yet. None once closed. */
function nextEmiOf(loan: Loan, now: Date): Date | null {
  if (loan.closedAt || !(loan.outstandingBalance > 0)) return null;
  const first = firstEmiOf(loan);
  const next = nextEmiDate(loan.emiDate, now);
  return first > next ? first : next;
}

/** EMIs left at today's rate and EMI (the planner's maths); null if the EMI can't cover interest. */
function emisLeft(loan: Loan): number | null {
  if (loan.closedAt) return 0;
  return amortise(loan.outstandingBalance, loan.interestRate, loan.emiAmount)?.length ?? null;
}

/** Floating or fixed, as the table's rate pill says it; nothing for a loan never asked. */
function ratePill(loan: Loan, now: Date) {
  if (!loan.rateType) return null;
  const floating = loan.rateType === 'FLOATING'
    || (loan.rateType === 'FIXED_THEN_FLOATING' && !!loan.fixedUntil && localDay(loan.fixedUntil) <= now);
  return <Pill tone={floating ? 'cyan' : 'slate'}>{floating ? 'Floating' : 'Fixed'}</Pill>;
}

function Stat({ label, sub, children }: { label: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[12.5px] text-muted-foreground">{label}</p>
      <p className="truncate font-display text-[20px] font-semibold tabular-nums">{children}</p>
      {sub && <p className="text-[12px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

function RepaidBar({ loan, className }: { loan: Loan; className?: string }) {
  const pct = principalRepaidPct(loan.principalAmount, loan.outstandingBalance);
  return (
    <div aria-hidden="true" className={cn('rounded-full bg-track', className)}>
      <div className={cn('h-full rounded-full', loan.closedAt ? 'bg-muted-foreground' : 'bg-success')} style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * Every loan in one table; the name button picks which one the cards below describe.
 * Below md the rows stack into a list.
 */
function LoansTable({ loans, selectedId, onSelect, now, onAdd }: {
  loans: Loan[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  now: Date;
  onAdd?: () => void;
}) {
  const titleId = useId();
  const active = loans.filter((l) => !l.closedAt);
  const partShare = loans.some((l) => l.sharePercent != null && l.sharePercent < 100);
  const ends = (l: Loan) => (l.closedAt ? closedLabel(l) : monthYear(localDay(l.endDate)));
  return (
    <Card role="region" aria-labelledby={titleId} className="p-5 sm:p-6">
      <CardHead
        id={titleId}
        title="Loans"
        sub={`${active.length} active${loans.length > active.length ? `, ${loans.length - active.length} closed` : ''}`}
        action={onAdd && <SmallButton tone="brand" onClick={onAdd}>Add loan</SmallButton>}
      />
      <div className="mt-3">
        <TableWrap
          min={900}
          list={[
            ...loans.map((l) => {
              const next = nextEmiOf(l, now);
              return (
                <MRow
                  key={l.id}
                  title={<button type="button" onClick={() => onSelect(l.id)} className="text-left font-medium hover:underline">{loanName(l)}</button>}
                  sub={`${Number(l.interestRate).toFixed(2)}%, EMI ${rupees(l.emiAmount)}, ${l.closedAt ? closedLabel(l) : `ends ${ends(l)}`}`}
                  right={rupees(l.outstandingBalance)}
                  rightSub={next ? `Next EMI ${formatDate(next)}` : undefined}
                />
              );
            }),
            <MRow
              key="total"
              title={<span className="font-semibold">{partShare ? 'Total · your share' : 'Total'}</span>}
              right={rupees(active.reduce((s, l) => s + outstandingShare(l), 0))}
              rightSub={`${rupees(active.reduce((s, l) => s + emiShare(l), 0))} a month`}
            />,
          ]}
        >
          <thead>
            <tr><Th>Loan</Th><Th>Rate</Th><Th right>EMI</Th><Th right>Outstanding</Th><Th>Repaid</Th><Th>Next EMI</Th><Th>Ends</Th></tr>
          </thead>
          <tbody>
            {loans.map((l) => {
              const look = loanLook(l.loanType);
              const Icon = look.icon;
              const isSelected = l.id === selectedId;
              const next = nextEmiOf(l, now);
              const pct = principalRepaidPct(l.principalAmount, l.outstandingBalance);
              return (
                <tr key={l.id} className={cn(isSelected && 'bg-primary/[0.04]', l.closedAt && 'text-muted-foreground')}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <span aria-hidden="true" className={cn('flex h-10 w-10 flex-none items-center justify-center rounded-xl', look.soft)}>
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <div className="min-w-0">
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => onSelect(l.id)}
                          className="max-w-full truncate text-left font-medium hover:underline"
                          title="Show this loan's details below"
                        >
                          {loanName(l)}
                        </button>
                        <p className="truncate text-[12px] text-muted-foreground">{loanSubline(l)}</p>
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold tabular-nums">{Number(l.interestRate).toFixed(2)}%</span>
                      {ratePill(l, now)}
                    </span>
                  </Td>
                  <Td right className="whitespace-nowrap tabular-nums">
                    {rupees(l.emiAmount)}
                    <span className="block text-[12px] text-muted-foreground">on the {ordinal(l.emiDate)}</span>
                  </Td>
                  <Td right className="font-semibold tabular-nums">{rupees(l.outstandingBalance)}</Td>
                  <Td className="min-w-[140px]">
                    <RepaidBar loan={l} className="h-2" />
                    <span className="mt-1 block text-[12px] text-muted-foreground">
                      {Math.round(pct)}% of {compactRupees(l.principalAmount)}
                    </span>
                  </Td>
                  <Td className="tabular-nums">{next ? formatDate(next) : '—'}</Td>
                  <Td>{ends(l)}</Td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <th scope="row" className="py-3 pr-4 text-left">{partShare ? 'Total · your share' : 'Total'}</th>
              <td />
              <td className="py-3 pr-4 text-right tabular-nums">{rupees(active.reduce((s, l) => s + emiShare(l), 0))}</td>
              <td className="py-3 pr-4 text-right tabular-nums">{rupees(active.reduce((s, l) => s + outstandingShare(l), 0))}</td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </TableWrap>
      </div>
    </Card>
  );
}

/** The loan picked in the table: where it stands, its rate over time, and the record buttons. */
function LoanDetailCard({ loan, interestToPay, now, canRecord, onEdit, onDelete, onRateChange, onPrepay, onCancelRateChange, className }: {
  loan: Loan;
  /** Interest left on the backend's schedule; undefined while it loads. */
  interestToPay: number | undefined;
  now: Date;
  /** Whether this viewer may record a change (not an admin looking at everyone). */
  canRecord: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onRateChange: () => void;
  onPrepay: () => void;
  /** Cancels a pending rate change, or dismisses one that could not be applied. */
  onCancelRateChange: (change: LoanRateChange) => void;
  className?: string;
}) {
  const pending = pendingRateChange(loan);
  const failed = failedRateChanges(loan);
  const rateChips = [rateTypeChip(loan), spreadChip(loan)].filter(Boolean) as string[];
  const paid = loan.closedAt ? loan.tenureMonths : emisDue(firstEmiOf(loan), now, loan.tenureMonths);
  const left = emisLeft(loan);
  const pct = principalRepaidPct(loan.principalAmount, loan.outstandingBalance);
  const share = loan.sharePercent;
  const active = !loan.closedAt;
  return (
    <Card role="region" aria-label={loanTitle(loan)} className={className}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[20px] font-semibold tracking-[-0.01em]">{loanName(loan)}</h2>
          <p className="text-[13px] text-muted-foreground">
            {[loanSubline(loan, true), `since ${formatDate(localDay(loan.disbursementDate))}`].filter(Boolean).join(', ')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {loan.closedAt && <Pill tone="slate">{closedLabel(loan)}</Pill>}
          {active && canRecord && <SmallButton onClick={onRateChange}>Record rate change</SmallButton>}
          {active && canRecord && <SmallButton tone="brand" onClick={onPrepay}>Record prepayment</SmallButton>}
          <IconButton label="Edit loan" onClick={onEdit} className="h-9 w-9 sm:h-9 sm:w-9"><Pencil className="h-4 w-4" aria-hidden="true" /></IconButton>
          <IconButton label="Delete loan" onClick={onDelete} className="h-9 w-9 sm:h-9 sm:w-9"><Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" /></IconButton>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Outstanding" sub={`of ${rupees(loan.principalAmount)} borrowed in ${monthYear(localDay(loan.disbursementDate))}`}>{rupees(loan.outstandingBalance)}</Stat>
        <Stat label="EMI" sub={`On the ${ordinal(loan.emiDate)}`}>{rupees(loan.emiAmount)}</Stat>
        <Stat label="Rate" sub={rateChips[0] ?? 'a year'}>{Number(loan.interestRate).toFixed(2)}%</Stat>
        <Stat label="Ends" sub={loan.closedAt ? undefined : left != null ? `${left} EMI${left === 1 ? '' : 's'} left` : undefined}>
          {loan.closedAt ? 'Closed' : monthYear(localDay(loan.endDate))}
        </Stat>
      </div>

      {(rateChips.length > 1 || pending) && (
        <ul aria-label="Rate" className="mt-4 flex flex-wrap items-center gap-2">
          {rateChips.slice(1).map((c) => (
            <li key={c} className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-subtle">{c}</li>
          ))}
          {pending && (
            <li className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-1 pl-2.5 pr-1 text-xs font-bold text-primary-text">
              New rate {pending.newRate.toFixed(2)}% from {formatDate(localDay(pending.effectiveFrom))}
              <button
                type="button"
                onClick={() => onCancelRateChange(pending)}
                aria-label={`Cancel the new rate of ${pending.newRate.toFixed(2)}%`}
                title="Cancel this rate change"
                className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-primary/15"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          )}
        </ul>
      )}
      {failed.map((c) => (
        <div key={c.id} role="alert" className="mt-3 flex items-start justify-between gap-3 rounded-2xl bg-danger/[0.08] px-3.5 py-2.5 text-sm text-danger-ink">
          <span>
            The rate change to {c.newRate.toFixed(2)}% from {formatDate(localDay(c.effectiveFrom))} could not be applied. {c.failedReason}
          </span>
          <button type="button" onClick={() => onCancelRateChange(c)} className="flex-none text-xs font-bold underline">Dismiss</button>
        </div>
      ))}
      <ScheduledBalanceNote loan={loan} />
      {share != null && share < 100 && (
        <p className="mt-3 text-xs text-muted-foreground">
          This view counts {share}% of this loan: {rupees(loan.outstandingBalanceShare ?? 0)}
        </p>
      )}

      <div className="mt-5">
        <div className="flex justify-between text-[12.5px] text-muted-foreground">
          <span>Repaid <span className="font-medium text-foreground">{compactRupees(loan.principalAmount - loan.outstandingBalance)}</span> of {compactRupees(loan.principalAmount)}</span>
          <span>{Math.round(pct)}%</span>
        </div>
        <RepaidBar loan={loan} className="mt-1.5 h-2.5" />
        <div className="mt-2 flex flex-wrap justify-between gap-x-4 text-[12.5px] text-muted-foreground">
          {/* Counted from the EMI dates, not from linked payments, which may be missing or partial. */}
          <span>{paid} of {loan.tenureMonths} EMIs {loan.closedAt ? 'paid' : 'due so far'}</span>
          {active && (
            <span>Interest still to pay <span className="font-semibold text-warning-ink">{interestToPay === undefined ? '—' : rupees(interestToPay)}</span></span>
          )}
        </div>
      </div>

      <RateHistory loan={loan} />
    </Card>
  );
}

/**
 * The stored balance is the figure the user entered: linking EMIs records them without
 * moving it. When the repayment schedule (replayed from the loan's terms, rate changes
 * and prepayments) puts today's balance a rupee or more away, say so and offer to update.
 */
function ScheduledBalanceNote({ loan }: { loan: Loan }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const scheduled = loan.scheduledBalance;
  const update = useMutation({
    mutationFn: (outstandingBalance: number) => loansApi.update(loan.id, { outstandingBalance }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['loan-amort', loan.id] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      invalidateNetWorth(qc);
      toast({ title: 'Outstanding balance updated', variant: 'success' });
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Could not update the balance', variant: 'error' }),
  });
  // The schedule is a monthly-rest estimate; a bank works interest daily and debits the EMI
  // during the day, so a gap under a tenth of an EMI is noise, not a stale balance.
  const tolerance = Math.max(1, loan.emiAmount * 0.1);
  if (loan.closedAt || scheduled == null || Math.abs(scheduled - loan.outstandingBalance) < tolerance) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-muted/60 px-3.5 py-2.5 text-sm">
      <span className="text-muted-foreground">
        Estimated balance from schedule: <span className="font-semibold text-foreground">{rupees(scheduled)}</span>.
        {' '}Linked EMIs do not automatically update the outstanding balance.
      </span>
      <SmallButton onClick={() => update.mutate(scheduled)} disabled={update.isPending}>
        {update.isPending ? 'Updating…' : `Update to ${rupees(scheduled)}`}
      </SmallButton>
    </div>
  );
}

/** An active loan other than the one picked: the four figures and a way in. */
function OtherLoanCard({ loan, canRecord, onShow, onPrepay }: {
  loan: Loan;
  canRecord: boolean;
  onShow: () => void;
  onPrepay: () => void;
}) {
  const steps = amortise(loan.outstandingBalance, loan.interestRate, loan.emiAmount);
  const interestLeft = steps?.reduce((s, x) => s + x.interest, 0);
  const chip = rateTypeChip(loan);
  return (
    <Card role="article" aria-label={loanName(loan)} className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-[18px] font-semibold">{loanName(loan)}</h3>
          <p className="text-[13px] text-muted-foreground">
            {[loanSubline(loan), chip ? `${chip.toLowerCase()} at ${Number(loan.interestRate).toFixed(2)}%` : `${Number(loan.interestRate).toFixed(2)}%`].filter(Boolean).join(', ')}
          </p>
        </div>
        <div className="flex gap-2">
          <SmallButton onClick={onShow} aria-label={`Show details of ${loanName(loan)}`}>Details</SmallButton>
          {canRecord && <SmallButton onClick={onPrepay} aria-label={`Record prepayment on ${loanName(loan)}`}>Record prepayment</SmallButton>}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Outstanding">{rupees(loan.outstandingBalance)}</Stat>
        <Stat label="EMI" sub={`On the ${ordinal(loan.emiDate)}`}>{rupees(loan.emiAmount)}</Stat>
        <Stat label="EMIs left">{steps ? steps.length : '—'}</Stat>
        <Stat label="Ends">{monthYear(localDay(loan.endDate))}</Stat>
      </div>
      {interestLeft != null && interestLeft > 0 && (
        <p className="mt-4 rounded-2xl bg-muted p-3.5 text-[13px]">
          Closing today saves roughly <span className="font-semibold">{rupees(interestLeft)}</span> in interest
          before any foreclosure charges.
        </p>
      )}
    </Card>
  );
}

export default function LoansPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  /** The loan in the form: undefined when closed, null when adding one. */
  const [formLoan, setFormLoan] = useState<Loan | null | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [showSchedule, setShowSchedule] = useState(false);
  /** The loan the prepayment dialog opens on; undefined when closed. */
  const [prepayFor, setPrepayFor] = useState<string | undefined>(undefined);
  /** Non-null when RecordRateChangeDialog is open, optionally pre-filled from the simulator. */
  const [rateDialog, setRateDialog] = useState<{ initialRate?: number; initialAdjust?: RateChangeAdjust } | null>(null);
  const [plannerTab, setPlannerTab] = useState<'prepayment' | 'rate'>('prepayment');
  /** The planner's prepayment, for the loan it was set on; another loan starts afresh. */
  const [plan, setPlan] = useState<{ loanId: string; amount: number; mode: PrepaymentMode } | null>(null);
  /** The rate-change simulator state, keyed by loan and its current rate so it resets cleanly. */
  const [rateSim, setRateSim] = useState<{ loanId: string; baseRate: number; newRate: number; mode: PrepaymentMode } | null>(null);
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;

  const { data: loans = [], isLoading } = useQuery({
    queryKey: ['loans', viewUserId],
    queryFn: () => loansApi.getAll(viewUserId),
  });
  // Under ['loans'], so recording a prepayment or rate change refreshes it with the list.
  const { data: interestPaid } = useQuery({
    queryKey: ['loans', 'interest-paid', viewUserId],
    queryFn: () => loansApi.getInterestPaid({ targetUserId: viewUserId }),
    enabled: loans.length > 0,
  });
  const { data: statement } = useQuery({
    queryKey: ['report-networth', viewUserId],
    queryFn: () => fetchNetWorthStatement(viewUserId),
    enabled: loans.length > 0,
  });

  // A <select> cannot display a value it has no <option> for. A MEMBER's `members` list
  // is always empty (useMemberSelector fetches /admin/users with `enabled: isAdmin`), so
  // the loan's existing owners are merged in: editing stays lossless whoever is looking.
  // A MEMBER still cannot ADD a co-owner they do not already share a loan with — there is
  // no non-admin member-listing endpoint (RealEstate has the same limitation).
  const ownerOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string }>();
    if (user) byId.set(user.id, { id: user.id, name: user.name });
    members.forEach((m) => byId.set(m.id, { id: m.id, name: m.name }));
    formLoan?.owners?.forEach((o) => {
      if (!byId.has(o.userId)) byId.set(o.userId, { id: o.userId, name: o.userName ?? 'Co-owner' });
    });
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [members, user, formLoan]);

  const deleteMutation = useMutation({
    mutationFn: loansApi.delete,
    // Deleting a loan SET NULLs Transaction.loanId (linked EMI payments revert to expenses)
    // and updates any secured Asset card's linked-loan display.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      invalidateNetWorth(qc);
      invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
    },
  });

  const cancelRateChange = useMutation({
    mutationFn: (c: LoanRateChange) => loansApi.cancelRateChange(c.loanId, c.id),
    onSuccess: (_, c) => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['loan-rate-changes', c.loanId] });
      toast({ title: c.failedReason ? 'Dismissed' : 'Rate change cancelled', variant: 'success' });
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Could not cancel the rate change', variant: 'error' }),
  });

  // Active loans first, biggest first, so the default pick is the one that matters most.
  const sortedLoans = useMemo(
    () => [...loans].sort((a, b) => Number(!!a.closedAt) - Number(!!b.closedAt) || outstandingShare(b) - outstandingShare(a)),
    [loans],
  );
  const activeLoans = sortedLoans.filter((l) => !l.closedAt);
  const selected = sortedLoans.find((l) => l.id === selectedId) ?? sortedLoans[0];
  const hasSchedule = !!selected && !selected.closedAt && selected.outstandingBalance > 0;

  // The schedule is the backend's (one formula, server-side): the next EMIs and the full
  // schedule read it.
  const { data: amort, isError: isAmortError } = useQuery({
    queryKey: ['loan-amort', selected?.id],
    queryFn: () => loansApi.getAmortization(selected!.id),
    enabled: hasSchedule,
  });
  const schedule: AmortizationRow[] = hasSchedule ? amort?.schedule ?? [] : [];
  // The backend dates rows from today; the EMI really falls on the loan's own day.
  const now = useMemo(() => new Date(), []);
  const emiDates = useMemo(
    () => (selected ? upcomingEmiDates(selected.emiDate, now, schedule.length) : []),
    [selected, now, schedule.length],
  );
  const interestToPay = !selected ? undefined
    : !hasSchedule ? 0
    : amort ? Number(amort.summary?.totalInterest ?? 0) : undefined;

  // The planners and the year chart share one active scenario; each resets when another loan is picked.
  const planFor = hasSchedule && plan?.loanId === selected.id ? plan : null;
  const amount = planFor?.amount ?? (hasSchedule ? startingPrepayment(selected.outstandingBalance) : 0);
  const mode = planFor?.mode ?? 'keepEmi';
  const setAmount = (a: number) => selected && setPlan({ loanId: selected.id, amount: a, mode });
  const setMode = (m: PrepaymentMode) => selected && setPlan({ loanId: selected.id, amount, mode: m });

  const rateFor = hasSchedule && rateSim?.loanId === selected.id && rateSim.baseRate === selected.interestRate ? rateSim : null;
  const simRate = rateFor?.newRate ?? (hasSchedule ? startingSimulatedRate(selected.interestRate) : 0);
  const defaultRateMode: PrepaymentMode = selected?.rateChangeAdjust === 'KEEP_TENURE' ? 'keepTenure' : 'keepEmi';
  const simRateMode: PrepaymentMode = rateFor?.mode ?? defaultRateMode;
  const setSimRate = (r: number) => selected && setRateSim({ loanId: selected.id, baseRate: selected.interestRate, newRate: r, mode: simRateMode });
  const setSimRateMode = (m: PrepaymentMode) => selected && setRateSim({ loanId: selected.id, baseRate: selected.interestRate, newRate: simRate, mode: m });

  const base = useMemo(
    () => (!hasSchedule
      ? null
      : plannerTab === 'rate'
        ? amortiseSettled(selected.outstandingBalance, selected.interestRate, selected.emiAmount, CURRENT_PAYOFF_MONTHS)
        : amortise(selected.outstandingBalance, selected.interestRate, selected.emiAmount)),
    [hasSchedule, selected, plannerTab],
  );
  const rateOutcome = useMemo(
    () => (hasSchedule && plannerTab === 'rate'
      ? simulateRateChange(selected.outstandingBalance, selected.interestRate, selected.emiAmount, simRate)
      : null),
    [hasSchedule, plannerTab, selected, simRate],
  );
  const effectiveRateMode: PrepaymentMode = rateOutcome?.keepEmi.ok ? simRateMode : 'keepTenure';
  const rateChanged = hasSchedule && Math.round(simRate * 100) !== Math.round(selected.interestRate * 100);
  const after = useMemo(
    () => {
      if (!hasSchedule) return null;
      if (plannerTab === 'rate') {
        return rateChanged
          ? scheduleAfterRateChange(selected.outstandingBalance, selected.interestRate, selected.emiAmount, simRate, effectiveRateMode)
          : null;
      }
      return amount > 0
        ? scheduleAfterPrepayment(selected.outstandingBalance, selected.interestRate, selected.emiAmount, amount, mode)
        : null;
    },
    [hasSchedule, plannerTab, selected, amount, mode, simRate, effectiveRateMode, rateChanged],
  );
  const chartDates = useMemo(
    () => (selected && base ? upcomingEmiDates(selected.emiDate, now, Math.max(base.length, after?.length ?? 0)) : []),
    [selected, base, after, now],
  );
  const rateChartSubtitle = plannerTab === 'rate' && selected && base && after
    ? `${loanName(selected)} at ${simRate.toFixed(2)}% (${effectiveRateMode === 'keepEmi' ? 'keep EMI' : 'keep tenure'}). Interest left: ${compactRupees(after.reduce((s, x) => s + x.interest, 0))} instead of ${compactRupees(base.reduce((s, x) => s + x.interest, 0))}.`
    : undefined;

  // Share-weighted, matching the dashboard. Falls back to the full figure for loans
  // with no owner rows (pre-multi-owner records). A closed loan has no EMI left to count.
  const totalEMI = activeLoans.reduce((s, l) => s + emiShare(l), 0);
  const totalOutstanding = activeLoans.reduce((s, l) => s + outstandingShare(l), 0);
  const partShare = activeLoans.some((l) => l.sharePercent != null && l.sharePercent < 100);
  const nextEmis = activeLoans.map((l) => nextEmiOf(l, now)).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime());
  const unknownInterest = interestPaid?.byLoan.filter((l) => l.interest == null).length ?? 0;
  const debtRatio = statement && statement.totalAssets > 0 ? (statement.totalLiabilities / statement.totalAssets) * 100 : null;
  const others = activeLoans.filter((l) => l.id !== selected?.id);
  const canRecord = !isViewingFamilyWide;
  // Reset both planners whenever the user switches loans so A -> B -> A always starts fresh.
  const selectLoan = (id: string) => {
    setSelectedId(id);
    setPlan(null);
    setRateSim(null);
  };
  const plannerSwitch = (
    <Segmented
      label="Loan simulator"
      value={plannerTab}
      onChange={setPlannerTab}
      options={SIMULATOR_TABS}
    />
  );

  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={`${activeLoans.length} active loan${activeLoans.length === 1 ? '' : 's'}, ${rupees(totalEMI)} a month in EMIs`}
        title="Loans & EMIs"
      />

      {isLoading ? (
        <div className="py-12 text-center text-muted-foreground">Loading loans…</div>
      ) : !selected ? (
        <EmptyState
          card
          icon={Landmark}
          title="No loans added yet"
          description="Add home, car, or personal loans to track EMIs, outstanding balance, and prepayment savings."
          actionLabel={isViewingFamilyWide ? undefined : 'Add loan'}
          onAction={isViewingFamilyWide ? undefined : () => setFormLoan(null)}
        />
      ) : (
        <>
          <section aria-label="Loan summary" className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4 lg:gap-0">
            <StatTile label="Outstanding" value={rupees(totalOutstanding)} note={partShare ? 'Your share of outstanding balance' : `Across ${activeLoans.length} active loan${activeLoans.length === 1 ? '' : 's'}`} />
            <StatTile label="EMIs every month" value={rupees(totalEMI)} note={nextEmis[0] ? `Next on ${formatDate(nextEmis[0])}` : 'None left to pay'} />
            <StatTile
              label="Interest paid this FY"
              value={interestPaid ? rupees(interestPaid.total) : '—'}
              note={interestPaid
                ? `Estimated, April to ${MONTHS[now.getMonth()]}${unknownInterest ? `; ${unknownInterest} loan${unknownInterest === 1 ? '' : 's'} missing start details` : ''}`
                : 'Calculated from loan schedules'}
            />
            <StatTile
              label="Debt to assets"
              value={debtRatio == null ? '—' : `${debtRatio.toFixed(1)}%`}
              note="Loans and card dues against assets"
            />
          </section>

          <LoansTable
            loans={sortedLoans}
            selectedId={selected.id}
            onSelect={selectLoan}
            now={now}
            onAdd={isViewingFamilyWide ? undefined : () => setFormLoan(null)}
          />

          <div className="grid gap-5 xl:grid-cols-12">
            <LoanDetailCard
              className={cn('p-5 sm:p-6', hasSchedule ? 'xl:col-span-7' : 'xl:col-span-12')}
              loan={selected}
              interestToPay={interestToPay}
              now={now}
              canRecord={canRecord}
              onEdit={() => setFormLoan(selected)}
              onDelete={() => deleteMutation.mutate(selected.id)}
              onRateChange={() => setRateDialog({})}
              onPrepay={() => setPrepayFor(selected.id)}
              onCancelRateChange={(c) => cancelRateChange.mutate(c)}
            />
            {hasSchedule && (
              plannerTab === 'prepayment' ? (
                <PrepaymentPlanner
                  className="p-5 sm:p-6 xl:col-span-5"
                  loan={selected}
                  now={now}
                  amount={amount}
                  mode={mode}
                  onAmount={setAmount}
                  onMode={setMode}
                  headerAction={plannerSwitch}
                />
              ) : (
                <RateChangeSimulator
                  className="p-5 sm:p-6 xl:col-span-5"
                  loan={selected}
                  now={now}
                  newRate={simRate}
                  mode={simRateMode}
                  onRate={setSimRate}
                  onMode={setSimRateMode}
                  onRecord={canRecord ? (initialRate, initialAdjust) => setRateDialog({ initialRate, initialAdjust }) : undefined}
                  headerAction={plannerSwitch}
                />
              )
            )}
          </div>

          {hasSchedule && (
            <div className="grid gap-5 xl:grid-cols-12">
              {base && (
                <InterestByYear
                  className="p-5 sm:p-6 xl:col-span-7"
                  loanName={loanName(selected)}
                  homeLoan={selected.loanType === 'HOME'}
                  base={base}
                  after={after}
                  dates={chartDates}
                  prepayment={amount}
                  subtitle={rateChartSubtitle}
                  baselineLabel={plannerTab === 'rate' ? 'At current rate' : 'Without prepaying'}
                  captionSuffix={plannerTab === 'rate' ? `, at ${simRate.toFixed(2)}%` : ', after the prepayment'}
                />
              )}
              {amort ? (
                <NextEmisCard
                  className={cn('p-5 sm:p-6', base ? 'xl:col-span-5' : 'xl:col-span-12')}
                  schedule={schedule}
                  dates={emiDates}
                  onFullSchedule={() => setShowSchedule(true)}
                />
              ) : (
                <Card className={cn('flex items-center justify-center p-6 text-sm text-muted-foreground', base ? 'xl:col-span-5' : 'xl:col-span-12')}>
                  {isAmortError
                    ? 'Could not calculate the schedule. Ensure the EMI covers monthly interest.'
                    : 'Loading schedule…'}
                </Card>
              )}
            </div>
          )}

          {others.length > 0 && (
            <section aria-labelledby="other-loans">
              <SectionHead id="other-loans" title="Other loans" sub={`${others.length} active`} />
              <div className="grid gap-5 lg:grid-cols-2">
                {others.map((l) => (
                  <OtherLoanCard
                    key={l.id}
                    loan={l}
                    canRecord={canRecord}
                    onShow={() => { selectLoan(l.id); window.scrollTo?.({ top: 0, behavior: 'smooth' }); }}
                    onPrepay={() => setPrepayFor(l.id)}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {showSchedule && selected && amort && (
        <ScheduleDialog
          loan={selected}
          schedule={schedule}
          dates={emiDates}
          totalInterest={interestToPay ?? 0}
          onClose={() => setShowSchedule(false)}
        />
      )}

      {rateDialog && (
        <RecordRateChangeDialog
          loans={activeLoans}
          initialLoanId={selected && !selected.closedAt ? selected.id : undefined}
          initialRate={rateDialog.initialRate}
          initialAdjust={rateDialog.initialAdjust}
          onSaved={() => setRateSim(null)}
          onClose={() => setRateDialog(null)}
        />
      )}

      {prepayFor !== undefined && (
        <RecordPrepaymentDialog
          loans={activeLoans}
          initialLoanId={prepayFor}
          onClose={() => setPrepayFor(undefined)}
        />
      )}

      {formLoan !== undefined && (
        <LoanFormDialog
          loan={formLoan}
          targetUserId={viewUserId}
          ownerOptions={ownerOptions}
          onClose={() => setFormLoan(undefined)}
        />
      )}
    </div>
  );
}
