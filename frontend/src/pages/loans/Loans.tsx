import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Landmark, Plus, Trash2, Edit2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { loansApi, type Loan, type AmortizationRow, type LoanRateChange } from '@/api/loans';
import { formatINRWhole } from '@/lib/indianFormat';
import { formatDate } from '@/lib/dateFormat';
import { emisDue, monthYear, ordinal, principalRepaidPct, upcomingEmiDates } from '@/lib/loanMaths';
import { cn } from '@/lib/utils';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import {
  failedRateChanges, firstEmiOf, loanLook, loanName, loanSubline, loanTitle, localDay,
  pendingRateChange, rateTypeChip, spreadChip,
} from '@/components/loans/loanDisplay';
import { PrepaymentSimulator } from '@/components/loans/PrepaymentSimulator';
import { NextEmisCard, YearlySplitCard } from '@/components/loans/ScheduleCards';
import { ScheduleDialog } from '@/components/loans/ScheduleDialog';
import { RecordPrepaymentDialog } from '@/components/loans/RecordPrepaymentDialog';
import { RecordRateChangeDialog } from '@/components/loans/RecordRateChangeDialog';
import { LoanFormDialog } from '@/components/loans/LoanFormDialog';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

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

interface LoanProgress {
  paid: number;
  total: number;
  principalPct: number;
}

function progressOf(loan: Loan, now: Date): LoanProgress {
  return {
    paid: loan.closedAt ? loan.tenureMonths : emisDue(firstEmiOf(loan), now, loan.tenureMonths),
    total: loan.tenureMonths,
    principalPct: principalRepaidPct(loan.principalAmount, loan.outstandingBalance),
  };
}

/** A label shown only where the table collapses into a list, on a phone. */
const PhoneLabel = ({ children }: { children: string }) => (
  <span className="mr-1 text-xs text-muted-foreground md:hidden">{children}</span>
);

/**
 * Every loan in one table; the button in the Loan cell picks which one the cards below
 * describe. Below md the rows stack into a list rather than scroll sideways.
 */
function LoansTable({ loans, selectedId, onSelect, now }: {
  loans: Loan[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  now: Date;
}) {
  const active = loans.filter((l) => !l.closedAt);
  const partShare = loans.some((l) => l.sharePercent != null && l.sharePercent < 100);
  const cell = 'md:table-cell md:border-b md:border-border md:px-3 md:py-3 md:align-middle';
  return (
    <section data-card="" aria-labelledby="your-loans" className="flex min-w-0 flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="your-loans" className="eyebrow">Your loans</h2>
        <span className="text-[13px] text-muted-foreground">Personal, education, gold and business loans show up here too</span>
      </div>
      <table className="block w-full text-sm md:table md:min-w-[900px]">
        <thead className="hidden md:table-header-group">
          <tr className="text-xs font-semibold text-muted-foreground">
            <th scope="col" className="w-[26%] border-b border-border px-3 pb-2.5 text-left font-semibold">Loan</th>
            <th scope="col" className="w-[10%] border-b border-border px-3 pb-2.5 text-left font-semibold">Type</th>
            <th scope="col" className="w-[14%] border-b border-border px-3 pb-2.5 text-right font-semibold">Outstanding</th>
            <th scope="col" className="w-[11%] border-b border-border px-3 pb-2.5 text-right font-semibold">EMI</th>
            <th scope="col" className="w-[8%] border-b border-border px-3 pb-2.5 text-right font-semibold">Rate</th>
            <th scope="col" className="w-[17%] border-b border-border px-3 pb-2.5 text-left font-semibold">Paid off</th>
            <th scope="col" className="w-[14%] border-b border-border px-3 pb-2.5 text-right font-semibold">Ends</th>
          </tr>
        </thead>
        <tbody className="block md:table-row-group">
          {loans.map((loan) => {
            const look = loanLook(loan.loanType);
            const Icon = look.icon;
            const progress = progressOf(loan, now);
            const isSelected = loan.id === selectedId;
            return (
              <tr
                key={loan.id}
                className={cn(
                  'grid grid-cols-2 gap-x-3 gap-y-2 border-b border-border py-3.5 md:table-row md:py-0',
                  isSelected && 'bg-primary/[0.04]',
                )}
              >
                <th scope="row" className={cn('col-span-2 text-left font-normal', cell)}>
                  <div className="flex items-center gap-3">
                    <span className={cn('flex h-10 w-10 flex-none items-center justify-center rounded-xl', look.soft)}>
                      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                    </span>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onSelect(loan.id)}
                        className="max-w-full truncate text-left font-semibold hover:underline"
                        title="Show this loan's details below"
                      >
                        {loanName(loan)}
                      </button>
                      <span className="truncate text-xs text-muted-foreground">{loanSubline(loan)}</span>
                    </div>
                  </div>
                </th>
                <td className={cn('flex items-center', cell)}>
                  <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', look.soft)}>
                    <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', look.solid)} />
                    {look.pill}
                  </span>
                </td>
                <td className={cn('text-right md:text-right', cell)}>
                  <PhoneLabel>Outstanding</PhoneLabel>
                  <span className="font-bold tabular-nums">{rupees(loan.outstandingBalance)}</span>
                </td>
                <td className={cn('whitespace-nowrap tabular-nums md:text-right', cell)}>
                  <PhoneLabel>EMI</PhoneLabel>
                  {rupees(loan.emiAmount)} · {ordinal(loan.emiDate)}
                </td>
                <td className={cn('text-right tabular-nums', cell)}>
                  <PhoneLabel>Rate</PhoneLabel>
                  {Number(loan.interestRate).toFixed(2)}%
                </td>
                <td className={cn('col-span-2', cell)}>
                  <div className="flex flex-col gap-1">
                    <div className="h-2 min-w-[120px] rounded-full bg-track" aria-hidden="true">
                      <div className={cn('h-2 rounded-full', look.solid)} style={{ width: `${progress.principalPct}%` }} />
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {progress.paid} of {progress.total} EMIs · {Math.round(progress.principalPct)}% of principal
                    </span>
                  </div>
                </td>
                <td className={cn('col-span-2 md:text-right', cell)}>
                  <PhoneLabel>Ends</PhoneLabel>
                  {loan.closedAt ? closedLabel(loan) : monthYear(localDay(loan.endDate))}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="block md:table-footer-group">
          <tr className="flex flex-wrap gap-x-4 gap-y-1 pt-3 font-bold md:table-row md:pt-0">
            <td className="md:border-t-2 md:border-border md:p-3">{partShare ? 'Total · your share' : 'Total'}</td>
            <td className="hidden md:table-cell md:border-t-2 md:border-border md:p-3" />
            <td className="tabular-nums md:border-t-2 md:border-border md:p-3 md:text-right">
              <PhoneLabel>Outstanding</PhoneLabel>{rupees(active.reduce((s, l) => s + outstandingShare(l), 0))}
            </td>
            <td className="tabular-nums md:border-t-2 md:border-border md:p-3 md:text-right">
              <PhoneLabel>EMIs</PhoneLabel>{rupees(active.reduce((s, l) => s + emiShare(l), 0))}
            </td>
            <td className="hidden md:table-cell md:border-t-2 md:border-border md:p-3" colSpan={3} />
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

/** The loan picked in the table: where it stands, and the two figures that matter monthly. */
function SelectedLoanCard({ loan, interestToPay, now, onEdit, onDelete, onCancelRateChange }: {
  loan: Loan;
  /** Interest left on the backend's schedule; undefined while it loads. */
  interestToPay: number | undefined;
  now: Date;
  onEdit: () => void;
  onDelete: () => void;
  /** Cancels a pending rate change, or dismisses one that could not be applied. */
  onCancelRateChange: (change: LoanRateChange) => void;
}) {
  const pending = pendingRateChange(loan);
  const failed = failedRateChanges(loan);
  const rateChips = [rateTypeChip(loan), spreadChip(loan)].filter(Boolean) as string[];
  const look = loanLook(loan.loanType);
  const Icon = look.icon;
  const progress = progressOf(loan, now);
  const paidPct = progress.total > 0 ? (progress.paid / progress.total) * 100 : 0;
  const share = loan.sharePercent;
  return (
    <section data-card="" aria-label={loanTitle(loan)} className="flex min-w-0 flex-[3_1_560px] flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className={cn('flex h-11 w-11 flex-none items-center justify-center rounded-[14px]', look.soft)}>
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="text-base font-bold">{loanTitle(loan)}</span>
            <span className="text-xs text-muted-foreground">{loanSubline(loan, true)}</span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {loan.closedAt && (
            <span className="rounded-full bg-track px-2.5 py-1 text-xs font-semibold text-subtle">{closedLabel(loan)}</span>
          )}
          <Button variant="ghost" size="icon" onClick={onEdit} aria-label="Edit loan"><Edit2 className="h-4 w-4" aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" onClick={onDelete} aria-label="Delete loan"><Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" /></Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-x-6 gap-y-2.5">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">Outstanding</span>
          <span className="figure text-[40px] leading-none tracking-[-0.04em] sm:text-[52px]">{rupees(loan.outstandingBalance)}</span>
        </div>
        <span className="pb-1.5 text-[13px] text-muted-foreground">
          of {rupees(loan.principalAmount)} borrowed in {monthYear(localDay(loan.disbursementDate))}
        </span>
      </div>
      <ul aria-label="Rate" className="-mt-1 flex flex-wrap items-center gap-2">
        <li className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-subtle">{Number(loan.interestRate).toFixed(2)}% a year</li>
        {rateChips.map((c) => (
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
      {failed.map((c) => (
        <div key={c.id} role="alert" className="-mt-1 flex items-start justify-between gap-3 rounded-2xl bg-danger/[0.08] px-3.5 py-2.5 text-sm text-danger-ink">
          <span>
            The rate change to {c.newRate.toFixed(2)}% from {formatDate(localDay(c.effectiveFrom))} couldn’t be applied. {c.failedReason}
          </span>
          <button type="button" onClick={() => onCancelRateChange(c)} className="flex-none text-xs font-bold underline">Dismiss</button>
        </div>
      ))}
      {share != null && share < 100 && (
        <p className="-mt-2 text-xs text-muted-foreground">
          This view counts {share}% of this loan: {rupees(loan.outstandingBalanceShare ?? 0)}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex h-3 overflow-hidden rounded-full bg-track" aria-hidden="true">
          <div className="bg-primary" style={{ width: `${paidPct}%` }} />
        </div>
        <div className="flex justify-between text-xs text-muted-foreground">
          {/* Counted from the EMI dates, not from recorded payments: no EMI payment is stored. */}
          <span>{progress.paid} of {progress.total} EMIs {loan.closedAt ? 'paid' : 'due so far'}</span>
          <span>{loan.closedAt ? closedLabel(loan) : `Ends ${monthYear(localDay(loan.endDate))}`}</span>
        </div>
      </div>

      {/* The design's third tile, "Tax benefit claimed this FY", is left out: nothing
          records a per-loan claim, and the Tax Centre's 24(b) figure is a capped,
          person-level projection, not this loan's. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(160px,100%),1fr))] gap-2.5">
        <div className="flex flex-col gap-0.5 rounded-2xl bg-muted/60 p-3.5">
          <span className="text-xs text-muted-foreground">EMI on the {ordinal(loan.emiDate)}</span>
          <span className="text-lg font-bold tabular-nums">{rupees(loan.emiAmount)}</span>
        </div>
        <div className="flex flex-col gap-0.5 rounded-2xl bg-muted/60 p-3.5">
          <span className="text-xs text-muted-foreground">Interest still to pay</span>
          <span className="text-lg font-bold tabular-nums text-warning-ink">
            {interestToPay === undefined ? '—' : rupees(interestToPay)}
          </span>
        </div>
      </div>
    </section>
  );
}

const SCHEDULE_CARD = 'flex min-w-0 items-center justify-center rounded-3xl border border-border bg-card p-7 text-sm text-muted-foreground';

export default function LoansPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  /** The loan in the form: undefined when closed, null when adding one. */
  const [formLoan, setFormLoan] = useState<Loan | null | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [showSchedule, setShowSchedule] = useState(false);
  const [showPrepayment, setShowPrepayment] = useState(false);
  const [showRateChange, setShowRateChange] = useState(false);
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;

  const { data: loans = [], isLoading } = useQuery({
    queryKey: ['loans', viewUserId],
    queryFn: () => loansApi.getAll(viewUserId),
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['report-networth'] });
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

  // The schedule is the backend's (one formula, server-side); every card below reads it.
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

  // Share-weighted, matching the dashboard. Falls back to the full figure for loans
  // with no owner rows (pre-multi-owner records). A closed loan has no EMI left to count.
  const totalEMI = activeLoans.reduce((s, l) => s + emiShare(l), 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${activeLoans.length} active loan${activeLoans.length === 1 ? '' : 's'} · ${rupees(totalEMI)} a month in EMIs`}
        title="Loans & EMIs"
        actions={<>
          {activeLoans.length > 0 && (
            <Button variant="outline" className="h-11" onClick={() => setShowRateChange(true)}>
              Record a rate change
            </Button>
          )}
          {activeLoans.length > 0 && (
            <Button variant="outline" className="h-11" onClick={() => setShowPrepayment(true)}>
              Record prepayment
            </Button>
          )}
          {!isViewingFamilyWide && (
            <Button className="h-11" onClick={() => setFormLoan(null)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Add loan
            </Button>
          )}
        </>}
      />

      {isLoading ? (
        <div className="py-12 text-center text-muted-foreground">Loading loans…</div>
      ) : !selected ? (
        <section data-card="" className="rounded-3xl border border-border bg-card">
          <EmptyState
            icon={Landmark}
            title="No loans added yet"
            description="Add a home, car or any other loan to see its EMIs, what is left to pay and what a prepayment would save."
            actionLabel={isViewingFamilyWide ? undefined : 'Add loan'}
            onAction={isViewingFamilyWide ? undefined : () => setFormLoan(null)}
          />
        </section>
      ) : (
        <>
          <LoansTable loans={sortedLoans} selectedId={selected.id} onSelect={setSelectedId} now={now} />

          <div className="flex flex-wrap gap-5">
            <SelectedLoanCard
              loan={selected}
              interestToPay={interestToPay}
              now={now}
              onEdit={() => setFormLoan(selected)}
              onDelete={() => deleteMutation.mutate(selected.id)}
              onCancelRateChange={(c) => cancelRateChange.mutate(c)}
            />
            {!selected.closedAt && (
              <div className="flex min-w-0 flex-[2_1_380px] flex-col">
                <PrepaymentSimulator key={selected.id} loan={selected} now={now} />
              </div>
            )}
          </div>

          {hasSchedule && (
            <div className="flex flex-wrap gap-5">
              {amort ? (
                <>
                  <div className="flex min-w-0 flex-[3_1_560px] flex-col">
                    <YearlySplitCard schedule={schedule} dates={emiDates} />
                  </div>
                  <div className="flex min-w-0 flex-[2_1_380px] flex-col">
                    <NextEmisCard schedule={schedule} dates={emiDates} onFullSchedule={() => setShowSchedule(true)} />
                  </div>
                </>
              ) : (
                <div className={cn(SCHEDULE_CARD, 'flex-1')}>
                  {isAmortError
                    ? 'Could not work out this loan’s schedule. Check its rate and EMI: the EMI has to cover a month’s interest.'
                    : 'Loading schedule…'}
                </div>
              )}
            </div>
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

      {showRateChange && (
        <RecordRateChangeDialog
          loans={activeLoans}
          initialLoanId={selected && !selected.closedAt ? selected.id : undefined}
          onClose={() => setShowRateChange(false)}
        />
      )}

      {showPrepayment && (
        <RecordPrepaymentDialog
          loans={activeLoans}
          initialLoanId={selected && !selected.closedAt ? selected.id : undefined}
          onClose={() => setShowPrepayment(false)}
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
