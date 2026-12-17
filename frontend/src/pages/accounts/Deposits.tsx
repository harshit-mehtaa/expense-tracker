import { useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, PiggyBank, Plus, Trash2, X } from 'lucide-react';
import { Button, SmallButton } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SectionHead } from '@/components/shared/SectionHead';
import { MRow, TableWrap, Td, Th } from '@/components/shared/MRow';
import { MaturityLadder } from '@/components/accounts/MaturityLadder';
import { buildMemberColorMap, MEMBER_FALLBACK_COLOR } from '@/lib/memberAvatar';
import { formatDate } from '@/lib/dateFormat';
import { relativeDays } from '@/lib/homeMetrics';
import { EmptyState } from '@/components/shared/EmptyState';
import { ActionsMenu } from '@/components/accounts/ActionsMenu';
import { investmentsApi, type FD, type RD } from '@/api/investments';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { getCurrentFY } from '@/lib/financialYear';
import {
  daysUntil, fdInterestBetween, fdValueOn, fyStart, rdInterestBetween,
  type HeldFD, type HeldRD,
} from '@/lib/depositMaths';
import { cn } from '@/lib/utils';
import { DepositCalculator } from './DepositCalculator';
import { AddDepositDialog } from '@/components/accounts/AddDepositDialog';
import { MASKED, dateOf, rupees, tenureLabel } from './display';
import { invalidateNetWorth, invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useHoldingDelete } from '@/components/shared/DeleteHoldingDialog';
import { ModalScope } from '@/hooks/useModal';

// Fixed and recurring deposits: the last section of Accounts & deposits. They used to be FD and RD tabs on Investments; the reskin files them with
// the bank accounts they sit next to. Same API, same query keys (['fds'], ['rds']).

type Owned = { userId?: string; userName?: string };

const optionalString = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

const DEFAULT_FD_FORM = {
  interestPayoutType: 'CUMULATIVE' as const,
  isTaxSaver: false,
  tdsApplicable: true,
  status: 'ACTIVE' as const,
};

const DEFAULT_RD_FORM = {
  status: 'ACTIVE' as const,
};

const rdSchema = z.object({
  bankName: z.string().min(1, 'Required'),
  monthlyInstallment: z.coerce.number<number>().positive(),
  interestRate: z.coerce.number<number>().positive(),
  tenureMonths: z.coerce.number<number>().int().positive(),
  startDate: z.string().min(1, 'Required'),
  maturityDate: z.string().min(1, 'Required'),
  status: z.enum(['ACTIVE', 'MATURED', 'CLOSED']).default('ACTIVE'),
  notes: optionalString,
});

const fdSchema = z.object({
  bankName: z.string().min(1, 'Required'),
  principalAmount: z.coerce.number<number>().positive(),
  interestRate: z.coerce.number<number>().positive(),
  tenureMonths: z.coerce.number<number>().int().positive(),
  startDate: z.string().min(1, 'Required'),
  maturityDate: z.string().min(1, 'Required'),
  interestPayoutType: z.enum(['CUMULATIVE', 'MONTHLY', 'QUARTERLY']).default('CUMULATIVE'),
  isTaxSaver: z.boolean().default(false),
  tdsApplicable: z.boolean().default(true),
  status: z.enum(['ACTIVE', 'MATURED', 'BROKEN']).default('ACTIVE'),
  notes: optionalString,
});

type RDForm = z.infer<typeof rdSchema>;
type RDFormInput = z.input<typeof rdSchema>;
type FDForm = z.infer<typeof fdSchema>;
type FDFormInput = z.input<typeof fdSchema>;

/** An FD as lib/depositMaths reads it. Money arrives as Decimal strings. */
export function heldFD(fd: FD): HeldFD {
  return {
    principal: Number(fd.principalAmount),
    ratePct: Number(fd.interestRate),
    payout: fd.interestPayoutType,
    start: dateOf(fd.startDate),
    maturity: dateOf(fd.maturityDate),
    maturityAmount: Number(fd.maturityAmount),
  };
}

export function heldRD(rd: RD): HeldRD {
  return {
    monthly: Number(rd.monthlyInstallment),
    ratePct: Number(rd.interestRate),
    tenureMonths: Number(rd.tenureMonths),
    start: dateOf(rd.startDate),
    maturity: dateOf(rd.maturityDate),
  };
}

const STATUS_WORD: Record<string, string> = { MATURED: 'Matured', BROKEN: 'Broken early', CLOSED: 'Closed' };

/** How close a maturity is worth calling out: within 45 days, as the mock does. */
const SOON_DAYS = 45;

export function DepositsPanel({ viewUserId, isViewingFamilyWide, adding, onAddingChange, masked = false }: {
  viewUserId?: string;
  isViewingFamilyWide: boolean;
  /** The section's "Add deposit" opens the form. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
  /** The page's "Hide balances": what the deposits hold and will pay. */
  masked?: boolean;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<{ kind: 'FD'; deposit: FD } | { kind: 'RD'; deposit: RD } | null>(null);
  const { members } = useMemberSelector();
  const { fds, rds } = useDeposits(viewUserId);

  // Deposits count toward net worth, and a tax-saver FD toward the 80C tracker
  // (investmentService / taxService), so those refresh too.
  const refreshNetWorth = () => invalidateNetWorth(qc);
  const refreshLinked = () => {
    invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
    qc.invalidateQueries({ queryKey: ['recurring-rules'] });
  };
  const deleteFD = useMutation({
    mutationFn: investmentsApi.deleteFD,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fds'] }); qc.invalidateQueries({ queryKey: ['tax-80c'] }); refreshNetWorth(); refreshLinked(); },
  });
  const deleteRD = useMutation({
    mutationFn: (id: string) => investmentsApi.deleteRD(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['rds'] }); refreshNetWorth(); refreshLinked(); },
  });
  // Payments linked to a deleted deposit count as spending again: warn first, refresh after.
  const fdDelete = useHoldingDelete('FIXED_DEPOSIT', (id) => deleteFD.mutate(id));
  const rdDelete = useHoldingDelete('RECURRING_DEPOSIT', (id) => deleteRD.mutate(id));

  const memberById = new Map(members.map((m) => [m.id, m]));
  const colors = buildMemberColorMap(members);
  const ownerName = (d: Owned) => d.userName || (d.userId ? memberById.get(d.userId)?.name : undefined);
  const hide = (text: string) => (masked ? MASKED : text);

  const now = new Date();
  const activeFDs = fds.filter((fd) => fd.status === 'ACTIVE');
  const activeRDs = rds.filter((rd) => rd.status === 'ACTIVE');
  // Interest earned so far this financial year (1 April to today), by every deposit that
  // ran in it — matured ones included, since their interest is still this year's income.
  // Computed here rather than read off the bank: each FD from its rate and payout type,
  // each RD instalment by instalment, all compounding quarterly (lib/depositMaths). It is
  // an estimate of the accrual the bank reports on Form 16A / the AIS, not a copy of it.
  const fy = fyStart(getCurrentFY());
  const interestThisFY = fds.filter((fd) => fd.status !== 'BROKEN').reduce((s, fd) => s + fdInterestBetween(heldFD(fd), fy, now), 0)
    + rds.filter((rd) => rd.status !== 'CLOSED').reduce((s, rd) => s + rdInterestBetween(heldRD(rd), fy, now), 0);
  // Each deposit's rate, weighted by what sits in it now (an FD's value, an RD's
  // instalments so far), so a large FD counts for more than a new RD.
  const weighted = [
    ...activeFDs.map((fd) => ({ rate: Number(fd.interestRate), weight: fdValueOn(heldFD(fd), now) })),
    ...activeRDs.map((rd) => ({ rate: Number(rd.interestRate), weight: Number(rd.totalDeposited) })),
  ];
  const totalWeight = weighted.reduce((s, w) => s + w.weight, 0);
  const averageRate = totalWeight > 0 ? weighted.reduce((s, w) => s + w.rate * w.weight, 0) / totalWeight : null;
  const atMaturity = [...activeFDs, ...activeRDs].reduce((s, d) => s + Number(d.maturityAmount), 0);
  const running = activeFDs.length + activeRDs.length;

  type Row = {
    key: string; kind: 'FD' | 'RD'; active: boolean; name: string; detail: string; owner?: string; ownerId?: string;
    amount: ReactNode; rate: string; today: number | null; maturityAmount: number; maturity: Date; ended?: string;
    edit: () => void; remove: () => void;
  };
  const row = (kind: 'FD' | 'RD', d: FD | RD): Row => {
    const fd = d as FD;
    const rd = d as RD;
    const active = d.status === 'ACTIVE';
    return {
      key: `${kind}-${d.id}`,
      kind,
      active,
      name: `${d.bankName} ${kind}`,
      detail: [
        tenureLabel(Number(d.tenureMonths)),
        kind === 'FD' && fd.isTaxSaver ? 'tax saver (80C)' : null,
        kind === 'FD' && fd.interestPayoutType === 'MONTHLY' ? 'monthly payout' : null,
        kind === 'FD' && fd.interestPayoutType === 'QUARTERLY' ? 'quarterly payout' : null,
      ].filter(Boolean).join(', '),
      owner: ownerName(d as Owned),
      ownerId: (d as Owned).userId,
      amount: kind === 'FD'
        ? hide(rupees(Number(fd.principalAmount)))
        : <>{hide(rupees(Number(rd.monthlyInstallment)))}<span className="block text-[12px] text-muted-foreground">a month, {Number(rd.installmentsPaid)} paid</span></>,
      rate: `${Number(d.interestRate).toFixed(2)}%`,
      // What it is worth today: an FD's grown value, an RD's instalments so far.
      today: !active ? null : kind === 'FD' ? fdValueOn(heldFD(fd), now) : Number(rd.totalDeposited),
      maturityAmount: Number(d.maturityAmount),
      maturity: dateOf(d.maturityDate),
      ended: active ? undefined : STATUS_WORD[d.status] ?? d.status,
      edit: () => setEditing(kind === 'FD' ? { kind, deposit: fd } : { kind, deposit: rd }),
      remove: () => void (kind === 'FD' ? fdDelete : rdDelete).request(d.id, `${d.bankName} ${kind}`),
    };
  };
  // Running deposits first, soonest to mature first.
  const rows = [...fds.map((d) => row('FD', d)), ...rds.map((d) => row('RD', d))].sort((a, b) =>
    Number(b.active) - Number(a.active) || a.maturity.getTime() - b.maturity.getTime());
  const soon = (r: Row) => {
    const left = daysUntil(r.maturity, now);
    return r.active && left < SOON_DAYS ? (left <= 0 ? 'Due to mature' : relativeDays(left)) : null;
  };

  const sub = [
    `${running} running`,
    running > 0 ? `${hide(rupees(atMaturity))} at maturity` : null,
    `interest this FY ${hide(rupees(interestThisFY))}`,
    averageRate !== null ? `average rate ${averageRate.toFixed(2)}%` : null,
  ].filter(Boolean).join(', ');

  return (
    <section id="deposits" aria-labelledby="deposits-title" className="scroll-mt-6 space-y-5">
      {fdDelete.dialog}
      {rdDelete.dialog}
      <SectionHead
        id="deposits-title"
        title="Fixed and recurring deposits"
        sub={sub.charAt(0).toUpperCase() + sub.slice(1)}
        action={<SmallButton tone="brand" onClick={() => onAddingChange(true)}><Plus className="h-4 w-4" aria-hidden="true" />Add deposit</SmallButton>}
        className="mb-0"
      />
      {running > 0 && !masked && (
        <MaturityLadder
          now={now}
          colorOf={(id) => (id && colors.get(id)) || MEMBER_FALLBACK_COLOR}
          deposits={rows.filter((r) => r.active).map((r) => ({
            id: r.key, name: r.name, ownerId: r.ownerId, ownerName: r.owner, maturity: r.maturity, amount: r.maturityAmount,
          }))}
        />
      )}
      <Card className="p-5 sm:p-6">
        {rows.length === 0 ? (
          <EmptyState
            icon={PiggyBank}
            title="No deposits yet"
            description="Add a fixed or recurring deposit to see what it is worth, when it matures and what it earns."
            actionLabel="Add deposit"
            onAction={() => onAddingChange(true)}
          />
        ) : (
          <TableWrap
            min={860}
            list={rows.map((r) => (
              <MRow
                key={r.key}
                title={r.name}
                sub={<>
                  {[isViewingFamilyWide ? r.owner : null, r.rate, r.ended ?? `matures ${formatDate(r.maturity)}`].filter(Boolean).join(', ')}
                  {soon(r) && <span className="font-semibold text-caution-ink"> {soon(r)!.toLowerCase()}</span>}
                </>}
                right={<span className="inline-flex items-center gap-1"><span className="text-success-ink">{hide(rupees(r.maturityAmount))}</span><ActionsMenuCell r={r} /></span>}
                rightSub={r.today !== null ? <>Today {hide(rupees(r.today))}</> : undefined}
              />
            ))}
          >
            <thead>
              <tr>
                <Th>Deposit</Th>
                {isViewingFamilyWide && <Th>Owner</Th>}
                <Th right>Amount</Th>
                <Th right>Rate</Th>
                <Th>Matures</Th>
                <Th right>Today</Th>
                <Th right>At maturity</Th>
                <Th><span className="sr-only">Actions</span></Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={cn(!r.active && 'text-muted-foreground')}>
                  <Td>
                    <p className="font-medium text-foreground">{r.name}</p>
                    <p className="text-[12px] text-muted-foreground">{r.detail}</p>
                  </Td>
                  {isViewingFamilyWide && <Td>{r.owner ?? '—'}</Td>}
                  <Td right>{r.amount}</Td>
                  <Td right>{r.rate}</Td>
                  <Td className="whitespace-nowrap">
                    <span className="tabular-nums">{formatDate(r.maturity)}</span>
                    {r.ended && <span className="block text-[12px]">{r.ended}</span>}
                    {soon(r) && <span className="block text-[12px] font-semibold text-caution-ink">{soon(r)}</span>}
                  </Td>
                  <Td right>{r.today === null ? '—' : hide(rupees(r.today))}</Td>
                  <Td right className="font-semibold"><span className={r.active ? 'text-success-ink' : undefined}>{hide(rupees(r.maturityAmount))}</span></Td>
                  <Td right><ActionsMenuCell r={r} /></Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      <DepositCalculator />

      {editing && (
        <DepositDialog
          editing={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {adding && !editing && (
        <AddDepositDialog
          targetUserId={viewUserId}
          ownerOptions={members.map((m) => ({ id: m.id, name: m.name }))}
          onClose={() => onAddingChange(false)}
        />
      )}
    </section>
  );
}

function ActionsMenuCell({ r, className }: { r: { name: string; edit: () => void; remove: () => void }; className?: string }) {
  return (
    <ActionsMenu
      label={`Actions for ${r.name}`}
      className={className}
      actions={[
        { label: 'Edit', icon: Pencil, onSelect: r.edit },
        { label: 'Delete', icon: Trash2, destructive: true, onSelect: r.remove },
      ]}
    />
  );
}

// ─── Add / edit a deposit ─────────────────────────────────────────────────────

const FIELD = 'h-11 w-full rounded-xl border border-border-strong bg-card px-3.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring';

function Field({ id, label, required, className, error, children }: {
  id: string; label: string; required?: boolean; className?: string; error?: string; children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[13px] font-semibold text-subtle">
        {label}{required && <span className="text-danger-ink" aria-hidden="true"> *</span>}
      </label>
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Edit a deposit. Adding one is AddDepositDialog's job. */
function DepositDialog({ editing, onClose }: {
  editing: { kind: 'FD'; deposit: FD } | { kind: 'RD'; deposit: RD };
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const kind = editing.kind;
  const fd = editing.kind === 'FD' ? editing.deposit : null;
  const rd = editing.kind === 'RD' ? editing.deposit : null;

  const fdForm = useForm<FDFormInput, unknown, FDForm>({
    resolver: zodResolver(fdSchema),
    defaultValues: fd ? {
      bankName: fd.bankName,
      principalAmount: Number(fd.principalAmount),
      interestRate: Number(fd.interestRate),
      tenureMonths: fd.tenureMonths,
      startDate: fd.startDate?.slice(0, 10),
      maturityDate: fd.maturityDate?.slice(0, 10),
      interestPayoutType: fd.interestPayoutType as FDForm['interestPayoutType'],
      isTaxSaver: fd.isTaxSaver,
      tdsApplicable: fd.tdsApplicable ?? true,
      status: fd.status,
      notes: fd.notes ?? '',
    } : DEFAULT_FD_FORM,
  });
  const rdForm = useForm<RDFormInput, unknown, RDForm>({
    resolver: zodResolver(rdSchema),
    defaultValues: rd ? {
      bankName: rd.bankName,
      monthlyInstallment: Number(rd.monthlyInstallment),
      interestRate: Number(rd.interestRate),
      tenureMonths: rd.tenureMonths,
      startDate: rd.startDate?.slice(0, 10),
      maturityDate: rd.maturityDate?.slice(0, 10),
      status: rd.status,
      notes: rd.notes ?? '',
    } : DEFAULT_RD_FORM,
  });


  const afterSave = (key: 'fds' | 'rds') => {
    qc.invalidateQueries({ queryKey: [key] });
    if (key === 'fds') qc.invalidateQueries({ queryKey: ['tax-80c'] });
    invalidateNetWorth(qc);
    onClose();
  };
  const saveFD = useMutation({
    mutationFn: (data: FDForm) => investmentsApi.updateFD(fd!.id, data),
    onSuccess: () => afterSave('fds'),
  });
  const saveRD = useMutation({
    mutationFn: (data: RDForm) => investmentsApi.updateRD(rd!.id, data),
    onSuccess: () => afterSave('rds'),
  });
  const pending = saveFD.isPending || saveRD.isPending;
  const failed = saveFD.error ?? saveRD.error;
  const noun = kind === 'FD' ? 'fixed deposit' : 'recurring deposit';

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-[2px] sm:p-6 md:pt-12">
        <div role="dialog" aria-modal="true" aria-labelledby="deposit-dialog-title" className="flex w-full max-w-[640px] flex-col rounded-[28px] border border-border bg-card shadow-popover">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-5 sm:px-7 sm:py-6">
            <h2 id="deposit-dialog-title" className="font-display text-[26px] font-semibold tracking-[-0.02em]">
              {`Edit ${noun}`}
            </h2>
            <button type="button" aria-label="Close" onClick={onClose} className="flex h-11 w-11 flex-none items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <form
            noValidate
            onSubmit={kind === 'FD' ? fdForm.handleSubmit((data) => saveFD.mutate(data)) : rdForm.handleSubmit((data) => saveRD.mutate(data))}
          >
            <div className="flex flex-col gap-[18px] px-5 py-6 sm:px-7">

              {kind === 'FD' ? (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field id="fd-bank" label="Bank" required error={fdForm.formState.errors.bankName?.message}>
                    <input id="fd-bank" {...fdForm.register('bankName')} placeholder="e.g. SBI" className={FIELD} />
                  </Field>
                  <Field id="fd-principal" label="Principal (₹)" required>
                    <input id="fd-principal" {...fdForm.register('principalAmount')} type="number" className={FIELD} />
                  </Field>
                  <Field id="fd-rate" label="Rate (% a year)" required>
                    <input id="fd-rate" {...fdForm.register('interestRate')} type="number" step="0.01" className={FIELD} />
                  </Field>
                  <Field id="fd-tenure" label="Tenure (months)" required>
                    <input id="fd-tenure" {...fdForm.register('tenureMonths')} type="number" className={FIELD} />
                  </Field>
                  <Field id="fd-payout" label="Interest" required>
                    <select id="fd-payout" {...fdForm.register('interestPayoutType')} className={FIELD}>
                      <option value="CUMULATIVE">Reinvested (cumulative)</option>
                      <option value="MONTHLY">Paid out monthly</option>
                      <option value="QUARTERLY">Paid out quarterly</option>
                    </select>
                  </Field>
                  <Field id="fd-start" label="Start date" required>
                    <input id="fd-start" {...fdForm.register('startDate')} type="date" className={FIELD} />
                  </Field>
                  <Field id="fd-maturity" label="Maturity date" required>
                    <input id="fd-maturity" {...fdForm.register('maturityDate')} type="date" className={FIELD} />
                  </Field>
                  <Field id="fd-status" label="Status" required>
                    <select id="fd-status" {...fdForm.register('status')} className={FIELD}>
                      <option value="ACTIVE">Running</option>
                      <option value="MATURED">Matured</option>
                      <option value="BROKEN">Broken early</option>
                    </select>
                  </Field>
                  <Field id="fd-notes" label="Notes">
                    <input id="fd-notes" {...fdForm.register('notes')} placeholder="Optional" className={FIELD} />
                  </Field>
                  <div className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" {...fdForm.register('isTaxSaver')} className="h-4 w-4 accent-primary" />Tax saver FD (80C)</label>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" {...fdForm.register('tdsApplicable')} className="h-4 w-4 accent-primary" />TDS applies</label>
                  </div>
                </div>
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field id="rd-bank" label="Bank" required error={rdForm.formState.errors.bankName?.message}>
                    <input id="rd-bank" {...rdForm.register('bankName')} placeholder="e.g. HDFC Bank" className={FIELD} />
                  </Field>
                  <Field id="rd-monthly" label="Every month (₹)" required>
                    <input id="rd-monthly" {...rdForm.register('monthlyInstallment')} type="number" className={FIELD} />
                  </Field>
                  <Field id="rd-rate" label="Rate (% a year)" required>
                    <input id="rd-rate" {...rdForm.register('interestRate')} type="number" step="0.01" className={FIELD} />
                  </Field>
                  <Field id="rd-tenure" label="Tenure (months)" required>
                    <input id="rd-tenure" {...rdForm.register('tenureMonths')} type="number" className={FIELD} />
                  </Field>
                  <Field id="rd-status" label="Status" required>
                    <select id="rd-status" {...rdForm.register('status')} className={FIELD}>
                      <option value="ACTIVE">Running</option>
                      <option value="MATURED">Matured</option>
                      <option value="CLOSED">Closed</option>
                    </select>
                  </Field>
                  <Field id="rd-start" label="Start date" required>
                    <input id="rd-start" {...rdForm.register('startDate')} type="date" className={FIELD} />
                  </Field>
                  <Field id="rd-maturity" label="Maturity date" required>
                    <input id="rd-maturity" {...rdForm.register('maturityDate')} type="date" className={FIELD} />
                  </Field>
                  <Field id="rd-notes" label="Notes" className="sm:col-span-2">
                    <input id="rd-notes" {...rdForm.register('notes')} placeholder="Optional" className={FIELD} />
                  </Field>
                </div>
              )}

              {failed && (
                <p role="alert" className="text-sm text-destructive">
                  {(failed as any)?.response?.data?.message ?? 'Deposit could not be saved'}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2.5 border-t border-border px-5 py-[18px] sm:px-7">
              <Button type="button" variant="outline" className="h-11" onClick={onClose}>Cancel</Button>
              <Button type="submit" className="h-11 px-[18px]" disabled={pending}>
                {pending ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </ModalScope>
  );
}


/** The FDs and RDs in view: one member's, or with none chosen the whole family's. */
export function useDeposits(viewUserId?: string, enabled = true) {
  const { data: fds = [] } = useQuery({
    queryKey: ['fds', viewUserId],
    queryFn: () => investmentsApi.getFDs(viewUserId ? { targetUserId: viewUserId } : undefined),
    enabled,
  });
  const { data: rds = [] } = useQuery({
    queryKey: ['rds', viewUserId],
    queryFn: () => investmentsApi.getRDs(viewUserId ? { targetUserId: viewUserId } : undefined),
    enabled,
  });
  return { fds, rds };
}
