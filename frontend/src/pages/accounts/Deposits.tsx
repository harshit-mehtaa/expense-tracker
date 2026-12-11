import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, PiggyBank, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatTile } from '@/components/shared/StatTile';
import { EmptyState } from '@/components/shared/EmptyState';
import { ActionsMenu } from '@/components/accounts/ActionsMenu';
import { investmentsApi, type FD, type RD } from '@/api/investments';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { getCurrentFY } from '@/lib/financialYear';
import {
  daysUntil, fdInterestBetween, fdValueOn, fyStart, monthsSince, rdInterestBetween, rdNextInstalment, termProgress,
  type HeldFD, type HeldRD,
} from '@/lib/depositMaths';
import { cn } from '@/lib/utils';
import { AccountCardShell } from './AccountCardShell';
import { DepositCalculator } from './DepositCalculator';
import { MASKED, dateOf, dayMonth, dayMonthYear, rupees, tenureLabel } from './display';
import { invalidateNetWorth } from '@/lib/queryInvalidation';

// Fixed and recurring deposits: the "Fixed & recurring deposits" tab of Accounts &
// deposits. They used to be FD and RD tabs on Investments; the reskin files them with
// the bank accounts they sit next to. Same API, same query keys (['fds'], ['rds']).

type Owned = { userId?: string; userName?: string };
type Owner = { name: string; color?: string | null } | null;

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
  monthlyInstallment: z.coerce.number().positive(),
  interestRate: z.coerce.number().positive(),
  tenureMonths: z.coerce.number().int().positive(),
  startDate: z.string().min(1, 'Required'),
  maturityDate: z.string().min(1, 'Required'),
  status: z.enum(['ACTIVE', 'MATURED', 'CLOSED']).default('ACTIVE'),
  notes: optionalString,
});

const fdSchema = z.object({
  bankName: z.string().min(1, 'Required'),
  principalAmount: z.coerce.number().positive(),
  interestRate: z.coerce.number().positive(),
  tenureMonths: z.coerce.number().int().positive(),
  startDate: z.string().min(1, 'Required'),
  maturityDate: z.string().min(1, 'Required'),
  interestPayoutType: z.enum(['CUMULATIVE', 'MONTHLY', 'QUARTERLY']).default('CUMULATIVE'),
  isTaxSaver: z.boolean().default(false),
  tdsApplicable: z.boolean().default(true),
  status: z.enum(['ACTIVE', 'MATURED', 'BROKEN']).default('ACTIVE'),
  notes: optionalString,
});

type RDForm = z.infer<typeof rdSchema>;
type FDForm = z.infer<typeof fdSchema>;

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

/** "7.10% · quarterly": the rate and how the interest arrives. A cumulative FD compounds
 *  quarterly; the payout kinds hand the interest over. */
function rateText(rate: number, payout?: string): string {
  const how = payout === 'MONTHLY' ? 'monthly payout' : payout === 'QUARTERLY' ? 'quarterly payout' : 'quarterly';
  return `${rate.toFixed(2)}% · ${how}`;
}

const STATUS_WORD: Record<string, string> = { MATURED: 'Matured', BROKEN: 'Broken early', CLOSED: 'Closed' };

interface Progress { pct: number; text: string; soon: boolean }

/** How far through its term an FD is, said the way the reskin does: days left near the
 *  end, months in before that. */
function fdProgress(fd: FD, now: Date): Progress {
  const held = heldFD(fd);
  if (fd.status !== 'ACTIVE') return { pct: 100, text: STATUS_WORD[fd.status] ?? fd.status, soon: false };
  if (now < held.start) return { pct: 0, text: `Starts ${dayMonthYear(held.start)}`, soon: false };
  const pct = termProgress(held.start, held.maturity, now);
  const left = daysUntil(held.maturity, now);
  if (left <= 0) return { pct: 100, text: 'Due to mature', soon: true };
  if (left <= 180) return { pct, text: `${left} day${left === 1 ? '' : 's'} left`, soon: left <= 30 };
  const months = monthsSince(held.start, now);
  return { pct, text: `${months} month${months === 1 ? '' : 's'} in`, soon: false };
}

function rdProgress(rd: RD): Progress {
  const paid = Number(rd.installmentsPaid);
  const tenure = Number(rd.tenureMonths);
  const pct = tenure > 0 ? Math.min((paid / tenure) * 100, 100) : 0;
  if (rd.status !== 'ACTIVE') return { pct, text: STATUS_WORD[rd.status] ?? rd.status, soon: false };
  const next = rdNextInstalment(heldRD(rd), paid);
  return { pct, text: `${paid} of ${tenure} paid${next ? ` · next ${dayMonth(next)}` : ''}`, soon: false };
}

function ProgressBar({ pct, tone }: { pct: number; tone: string }) {
  return (
    <div className="h-2 rounded-full bg-track" aria-hidden="true">
      <div className={cn('h-2 rounded-full', tone)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** A running deposit on the Accounts tab, as a card beside EPF, PPF and demat. */
export function DepositCard({ kind, deposit, owner, masked, now }: {
  kind: 'FD' | 'RD';
  deposit: FD | RD;
  owner: Owner;
  masked: boolean;
  now: Date;
}) {
  const isFD = kind === 'FD';
  const fd = deposit as FD;
  const rd = deposit as RD;
  const progress = isFD ? fdProgress(fd, now) : rdProgress(rd);
  const start = dateOf(deposit.startDate);
  const maturity = dateOf(deposit.maturityDate);
  const name = `${deposit.bankName} ${isFD ? 'Fixed deposit' : 'Recurring deposit'}`;
  const hide = (text: string) => (masked ? MASKED : text);
  return (
    <AccountCardShell
      icon={PiggyBank}
      tone={isFD ? 'bg-cyan/[0.12] text-cyan-ink' : 'bg-violet/[0.12] text-violet-ink'}
      name={name}
      sub={`${Number(deposit.interestRate).toFixed(2)}% · ${tenureLabel(Number(deposit.tenureMonths))}`}
      owner={owner}
      figure={hide(rupees(isFD ? Number(fd.principalAmount) : Number(rd.totalDeposited)))}
    >
      <div className="flex flex-col gap-1.5">
        <ProgressBar pct={progress.pct} tone={isFD ? 'bg-cyan' : 'bg-violet'} />
        <div className="flex justify-between gap-2 text-xs text-muted-foreground">
          <span>Started {dayMonthYear(start)}</span>
          <span className={cn(progress.soon && 'font-semibold text-caution-ink')}>{progress.text}</span>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Matures {dayMonthYear(maturity)} → {hide(rupees(Number(deposit.maturityAmount)))}
      </p>
    </AccountCardShell>
  );
}

export function DepositsPanel({ viewUserId, isViewingFamilyWide, adding, onAddingChange }: {
  viewUserId?: string;
  isViewingFamilyWide: boolean;
  /** The header's "Add deposit" opens the form; the page owns the button. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<{ kind: 'FD'; deposit: FD } | { kind: 'RD'; deposit: RD } | null>(null);
  const { members } = useMemberSelector();
  const { fds, rds } = useDeposits(viewUserId);

  // Deposits count toward net worth, and a tax-saver FD toward the 80C tracker
  // (investmentService / taxService), so those refresh too.
  const refreshNetWorth = () => invalidateNetWorth(qc);
  const deleteFD = useMutation({
    mutationFn: investmentsApi.deleteFD,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fds'] }); qc.invalidateQueries({ queryKey: ['tax-80c'] }); refreshNetWorth(); },
  });
  const deleteRD = useMutation({
    mutationFn: (id: string) => investmentsApi.deleteRD(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['rds'] }); refreshNetWorth(); },
  });

  const memberById = new Map(members.map((m) => [m.id, m]));
  const ownerName = (d: Owned) => d.userName || (d.userId ? memberById.get(d.userId)?.name : undefined);

  // ── The four figures ────────────────────────────────────────────────────────
  const now = new Date();
  const activeFDs = fds.filter((fd) => fd.status === 'ACTIVE');
  const activeRDs = rds.filter((rd) => rd.status === 'ACTIVE');
  const fdNow = activeFDs.reduce((s, fd) => s + fdValueOn(heldFD(fd), now), 0);
  const rdNow = activeRDs.reduce((s, rd) => s + Number(rd.totalDeposited), 0);
  // Interest earned so far this financial year (1 April to today), by every deposit that
  // ran in it — matured ones included, since their interest is still this year's income.
  // Computed here rather than read off the bank: each FD from its rate and payout type,
  // each RD instalment by instalment, all compounding quarterly (lib/depositMaths). It is
  // an estimate of the accrual the bank reports on Form 16A / the AIS, not a copy of it.
  const fy = fyStart(getCurrentFY());
  const interestThisFY = fds.filter((fd) => fd.status !== 'BROKEN').reduce((s, fd) => s + fdInterestBetween(heldFD(fd), fy, now), 0)
    + rds.filter((rd) => rd.status !== 'CLOSED').reduce((s, rd) => s + rdInterestBetween(heldRD(rd), fy, now), 0);
  const upcoming = [
    ...activeFDs.map((d) => ({ name: `${d.bankName} FD`, date: dateOf(d.maturityDate), amount: Number(d.maturityAmount) })),
    ...activeRDs.map((d) => ({ name: `${d.bankName} RD`, date: dateOf(d.maturityDate), amount: Number(d.maturityAmount) })),
  ].filter((d) => daysUntil(d.date, now) >= 0).sort((a, b) => a.date.getTime() - b.date.getTime());
  const next = upcoming[0];
  // Each deposit's rate, weighted by what sits in it now (an FD's value, an RD's
  // instalments so far), so a large FD counts for more than a new RD.
  const weighted = [
    ...activeFDs.map((fd) => ({ rate: Number(fd.interestRate), weight: fdValueOn(heldFD(fd), now) })),
    ...activeRDs.map((rd) => ({ rate: Number(rd.interestRate), weight: Number(rd.totalDeposited) })),
  ];
  const totalWeight = weighted.reduce((s, w) => s + w.weight, 0);
  const averageRate = totalWeight > 0 ? weighted.reduce((s, w) => s + w.rate * w.weight, 0) / totalWeight : null;

  type Row = { key: string; kind: 'FD' | 'RD'; active: boolean; name: string; sub: string; amount: string; rate: string; progress: Progress; maturityAmount: number; maturity: Date; edit: () => void; remove: () => void };
  const row = (kind: 'FD' | 'RD', d: FD | RD): Row => ({
    key: `${kind}-${d.id}`,
    kind,
    active: d.status === 'ACTIVE',
    name: `${d.bankName} ${kind}`,
    sub: [
      tenureLabel(Number(d.tenureMonths)),
      kind === 'FD' && (d as FD).isTaxSaver ? 'Tax saver (80C)' : null,
      isViewingFamilyWide ? ownerName(d as Owned) : null,
    ].filter(Boolean).join(' · '),
    amount: kind === 'FD' ? rupees(Number((d as FD).principalAmount)) : `${rupees(Number((d as RD).monthlyInstallment))} / month`,
    rate: rateText(Number(d.interestRate), kind === 'FD' ? (d as FD).interestPayoutType : undefined),
    progress: kind === 'FD' ? fdProgress(d as FD, now) : rdProgress(d as RD),
    maturityAmount: Number(d.maturityAmount),
    maturity: dateOf(d.maturityDate),
    edit: () => setEditing(kind === 'FD' ? { kind, deposit: d as FD } : { kind, deposit: d as RD }),
    remove: () => (kind === 'FD' ? deleteFD.mutate(d.id) : deleteRD.mutate(d.id)),
  });
  // Running deposits first, soonest to mature first.
  const rows = [...fds.map((d) => row('FD', d)), ...rds.map((d) => row('RD', d))].sort((a, b) =>
    Number(b.active) - Number(a.active) || a.maturity.getTime() - b.maturity.getTime());

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="In deposits now"
          dot="bg-cyan"
          value={rupees(fdNow + rdNow)}
          note={`FDs ${rupees(fdNow)} · RD${activeRDs.length === 1 ? '' : 's'} ${rupees(rdNow)}`}
        />
        <StatTile label="Interest this FY" dot="bg-success" value={rupees(interestThisFY)} note="Taxable at your slab" />
        <StatTile
          label="Next maturity"
          dot="bg-warning"
          value={next ? dayMonthYear(next.date) : '—'}
          note={next ? `${next.name} · ${rupees(next.amount)}` : 'Nothing running'}
        />
        <StatTile label="Average rate" dot="bg-info" value={averageRate === null ? '—' : `${averageRate.toFixed(2)}%`} />
      </div>

      <section data-card="" aria-labelledby="your-deposits" className="flex min-w-0 flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
        <h2 id="your-deposits" className="eyebrow">Your deposits</h2>
        {rows.length === 0 ? (
          <EmptyState
            icon={PiggyBank}
            title="No deposits yet"
            description="Add a fixed or recurring deposit to see what it is worth, when it matures and what it earns."
            actionLabel="Add deposit"
            onAction={() => onAddingChange(true)}
          />
        ) : (
          // One table at every width: on a phone each row stacks into a card instead of
          // scrolling sideways (the header row is visually hidden but still read out).
          <table className="block w-full text-sm md:table">
            <thead className="sr-only md:not-sr-only md:table-header-group">
              <tr className="border-b border-border text-left text-xs font-semibold text-muted-foreground">
                <th scope="col" className="pb-2.5 pr-4 font-semibold">Deposit</th>
                <th scope="col" className="pb-2.5 pr-4 font-semibold">Amount</th>
                <th scope="col" className="pb-2.5 pr-4 font-semibold">Rate</th>
                <th scope="col" className="pb-2.5 pr-4 font-semibold">Progress</th>
                <th scope="col" className="pb-2.5 text-right font-semibold">At maturity</th>
                <th scope="col" className="w-10 pb-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="block md:table-row-group">
              {rows.map((r) => (
                <tr key={r.key} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 border-b border-border py-3.5 md:table-row">
                  <td className="md:py-3.5 md:pr-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className={cn('flex h-10 w-10 flex-none items-center justify-center rounded-xl', r.kind === 'FD' ? 'bg-cyan/[0.12] text-cyan-ink' : 'bg-violet/[0.12] text-violet-ink')}>
                        <PiggyBank className="h-5 w-5" strokeWidth={1.8} />
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-bold">{r.name}</span>
                        <span className="truncate text-xs text-muted-foreground">{r.sub}</span>
                      </div>
                    </div>
                  </td>
                  <td className="row-start-1 col-start-2 self-center md:py-3.5 md:pr-4">
                    <ActionsMenuCell r={r} className="md:hidden" />
                    <span className="hidden font-semibold tabular-nums md:inline">{r.amount}</span>
                  </td>
                  <td className="col-span-2 flex justify-between gap-3 text-subtle md:table-cell md:py-3.5 md:pr-4">
                    <span className="font-semibold text-foreground tabular-nums md:hidden">{r.amount}</span>
                    {r.rate}
                  </td>
                  <td className="col-span-2 md:w-[22%] md:py-3.5 md:pr-4">
                    <div className="flex flex-col gap-1.5">
                      <ProgressBar pct={r.progress.pct} tone={r.kind === 'FD' ? 'bg-cyan' : 'bg-violet'} />
                      <span className={cn('text-xs text-muted-foreground', r.progress.soon && 'font-semibold text-caution-ink')}>{r.progress.text}</span>
                    </div>
                  </td>
                  <td className="col-span-2 flex items-baseline justify-between gap-3 md:table-cell md:py-3.5 md:text-right">
                    <span className="font-bold tabular-nums md:block">{rupees(r.maturityAmount)}</span>
                    <span className="text-xs text-muted-foreground md:block">{dayMonthYear(r.maturity)}</span>
                  </td>
                  <td className="hidden md:table-cell md:py-3.5 md:pl-2">
                    <ActionsMenuCell r={r} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <DepositCalculator />

      {(adding || editing) && (
        <DepositDialog
          editing={editing}
          viewUserId={viewUserId}
          onClose={() => { onAddingChange(false); setEditing(null); }}
        />
      )}
    </div>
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

function DepositDialog({ editing, viewUserId, onClose }: {
  editing: { kind: 'FD'; deposit: FD } | { kind: 'RD'; deposit: RD } | null;
  viewUserId?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { isAdmin, members } = useMemberSelector();
  const [kind, setKind] = useState<'FD' | 'RD'>(editing?.kind ?? 'FD');
  const [ownerId, setOwnerId] = useState(viewUserId ?? user?.id ?? '');
  const fd = editing?.kind === 'FD' ? editing.deposit : null;
  const rd = editing?.kind === 'RD' ? editing.deposit : null;

  const fdForm = useForm<FDForm>({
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
  const rdForm = useForm<RDForm>({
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // An admin says whose deposit this is; the server ignores the choice from anyone else.
  const target = isAdmin && ownerId ? { targetUserId: ownerId } : undefined;
  const afterSave = (key: 'fds' | 'rds') => {
    qc.invalidateQueries({ queryKey: [key] });
    if (key === 'fds') qc.invalidateQueries({ queryKey: ['tax-80c'] });
    invalidateNetWorth(qc);
    onClose();
  };
  const saveFD = useMutation({
    mutationFn: (data: FDForm) => (fd ? investmentsApi.updateFD(fd.id, data) : investmentsApi.createFD(data, target)),
    onSuccess: () => afterSave('fds'),
  });
  const saveRD = useMutation({
    mutationFn: (data: RDForm) => (rd ? investmentsApi.updateRD(rd.id, data) : investmentsApi.createRD(data, target)),
    onSuccess: () => afterSave('rds'),
  });
  const pending = saveFD.isPending || saveRD.isPending;
  const failed = saveFD.error ?? saveRD.error;
  const noun = kind === 'FD' ? 'fixed deposit' : 'recurring deposit';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-[2px] sm:p-6 md:pt-12">
      <div role="dialog" aria-modal="true" aria-labelledby="deposit-dialog-title" className="flex w-full max-w-[640px] flex-col rounded-[28px] border border-border bg-card shadow-popover">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-5 sm:px-7 sm:py-6">
          <h2 id="deposit-dialog-title" className="font-display text-[26px] font-semibold tracking-[-0.02em]">
            {editing ? `Edit ${noun}` : 'Add deposit'}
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
            {!editing && (
              <div role="group" aria-label="Deposit type" className="flex gap-1 self-start rounded-[14px] bg-muted p-1">
                {(['FD', 'RD'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={kind === k}
                    onClick={() => setKind(k)}
                    className={cn('h-10 rounded-[10px] px-[18px] text-sm font-bold', kind === k ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
                  >
                    {k === 'FD' ? 'Fixed deposit' : 'Recurring deposit'}
                  </button>
                ))}
              </div>
            )}

            {kind === 'FD' ? (
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field id="fd-bank" label="Bank" required error={fdForm.formState.errors.bankName?.message}>
                  <input id="fd-bank" {...fdForm.register('bankName')} placeholder="e.g. SBI" className={FIELD} />
                </Field>
                <OwnerField show={isAdmin && !editing} value={ownerId} onChange={setOwnerId} members={members} />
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
                <OwnerField show={isAdmin && !editing} value={ownerId} onChange={setOwnerId} members={members} />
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
              {pending ? 'Saving…' : editing ? 'Save changes' : `Add ${noun}`}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function OwnerField({ show, value, onChange, members }: {
  show: boolean;
  value: string;
  onChange: (id: string) => void;
  members: { id: string; name: string }[];
}) {
  if (!show) return null;
  return (
    <Field id="deposit-owner" label="Belongs to">
      <select id="deposit-owner" value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
        {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </Field>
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
