import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CalendarDays, Landmark, Pencil, Plus, Trash2 } from 'lucide-react';
import { formatDate } from '@/lib/dateFormat';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { investmentsApi, type FD, type RD } from '@/api/investments';
import { cn } from '@/lib/utils';

// Fixed and recurring deposits: the "Fixed & recurring deposits" tab of Accounts &
// deposits. They used to be FD and RD tabs on Investments; the reskin files them with
// the bank accounts they sit next to. Same API, same query keys (['fds'], ['rds']).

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

export function DepositsPanel({ viewUserId, isViewingFamilyWide }: {
  viewUserId?: string;
  isViewingFamilyWide: boolean;
}) {
  const qc = useQueryClient();
  const [showFDForm, setShowFDForm] = useState(false);
  const [editingFD, setEditingFD] = useState<FD | null>(null);
  const [showRDForm, setShowRDForm] = useState(false);
  const [editingRD, setEditingRD] = useState<RD | null>(null);

  const { fds, rds } = useDeposits(viewUserId);

  const fdForm = useForm<FDForm>({ resolver: zodResolver(fdSchema), defaultValues: DEFAULT_FD_FORM });
  const rdForm = useForm<RDForm>({ resolver: zodResolver(rdSchema), defaultValues: DEFAULT_RD_FORM });

  // Deposits count toward net worth (Home, Reports › Net worth, the net-worth history),
  // and a tax-saver FD toward the 80C tracker (investmentService / taxService), so those
  // refresh too rather than wait out the 5-minute staleTime.
  const invalidateNetWorth = () => {
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['report-networth'] });
    qc.invalidateQueries({ queryKey: ['net-worth-history'] });
  };
  const invalidateFDs = () => {
    qc.invalidateQueries({ queryKey: ['fds'] });
    qc.invalidateQueries({ queryKey: ['tax-80c'] });
    invalidateNetWorth();
  };
  const invalidateRDs = () => {
    qc.invalidateQueries({ queryKey: ['rds'] });
    invalidateNetWorth();
  };

  const createFDMutation = useMutation({
    mutationFn: (data: FDForm) => investmentsApi.createFD(data, viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => { invalidateFDs(); setShowFDForm(false); setEditingFD(null); fdForm.reset(DEFAULT_FD_FORM); },
  });

  const updateFDMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: FDForm }) => investmentsApi.updateFD(id, data),
    onSuccess: () => { invalidateFDs(); setShowFDForm(false); setEditingFD(null); fdForm.reset(DEFAULT_FD_FORM); },
  });

  const deleteFDMutation = useMutation({
    mutationFn: investmentsApi.deleteFD,
    onSuccess: () => invalidateFDs(),
  });

  const createRDMutation = useMutation({
    mutationFn: (data: RDForm) => investmentsApi.createRD(data, viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => { invalidateRDs(); setShowRDForm(false); setEditingRD(null); rdForm.reset(DEFAULT_RD_FORM); },
  });

  const updateRDMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: RDForm }) => investmentsApi.updateRD(id, data),
    onSuccess: () => { invalidateRDs(); setShowRDForm(false); setEditingRD(null); rdForm.reset(DEFAULT_RD_FORM); },
  });

  const deleteRDMutation = useMutation({
    mutationFn: (id: string) => investmentsApi.deleteRD(id),
    onSuccess: () => invalidateRDs(),
  });

  function openAddFD() {
    setEditingFD(null);
    fdForm.reset(DEFAULT_FD_FORM);
    setShowFDForm(true);
  }

  function openEditFD(fd: FD) {
    setEditingFD(fd);
    fdForm.reset({
      bankName: fd.bankName,
      principalAmount: fd.principalAmount,
      interestRate: fd.interestRate,
      tenureMonths: fd.tenureMonths,
      startDate: fd.startDate?.slice(0, 10),
      maturityDate: fd.maturityDate?.slice(0, 10),
      interestPayoutType: fd.interestPayoutType as FDForm['interestPayoutType'],
      isTaxSaver: fd.isTaxSaver,
      tdsApplicable: (fd as any).tdsApplicable ?? true,
      status: fd.status,
      notes: fd.notes ?? '',
    });
    setShowFDForm(true);
  }

  function closeFDForm() {
    setShowFDForm(false);
    setEditingFD(null);
    fdForm.reset(DEFAULT_FD_FORM);
  }

  function openAddRD() {
    setEditingRD(null);
    rdForm.reset(DEFAULT_RD_FORM);
    setShowRDForm(true);
  }

  function openEditRD(rd: RD) {
    setEditingRD(rd);
    rdForm.reset({
      bankName: rd.bankName,
      monthlyInstallment: rd.monthlyInstallment,
      interestRate: rd.interestRate,
      tenureMonths: rd.tenureMonths,
      startDate: rd.startDate?.slice(0, 10),
      maturityDate: rd.maturityDate?.slice(0, 10),
      status: rd.status,
      notes: rd.notes ?? '',
    });
    setShowRDForm(true);
  }

  function closeRDForm() {
    setShowRDForm(false);
    setEditingRD(null);
    rdForm.reset(DEFAULT_RD_FORM);
  }

  function daysUntil(value?: string | null) {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return Math.ceil((date.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  }

  function dateProgress(startDate?: string | null, endDate?: string | null) {
    if (!startDate || !endDate) return 0;
    const start = new Date(startDate).getTime();
    const end = new Date(endDate).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
    return Math.max(0, Math.min(((Date.now() - start) / (end - start)) * 100, 100));
  }

  function statusClasses(status: string) {
    switch (status) {
      case 'ACTIVE':
        return 'bg-success/[0.12] text-success-ink';
      case 'PAUSED':
        return 'bg-caution/[0.12] text-caution-ink';
      case 'MATURED':
      case 'CLOSED':
      case 'STOPPED':
        return 'bg-muted text-muted-foreground';
      case 'BROKEN':
        return 'bg-danger/[0.12] text-danger-ink';
      default:
        return 'bg-muted text-muted-foreground';
    }
  }

  function renderOwnerBadge(ownerName?: string | null) {
    if (!isViewingFamilyWide || !ownerName) return null;
    return (
      <span className="inline-flex max-w-full items-center rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
        <span className="truncate">{ownerName}</span>
      </span>
    );
  }

  // The deposit-wide signals Investments used to show: how many are running, what they
  // pay out, and which fixed deposits come due within a month.
  const activeFDs = fds.filter((fd) => fd.status === 'ACTIVE');
  const activeRDs = rds.filter((rd) => rd.status === 'ACTIVE');
  const maturityValue = activeFDs.reduce((sum, fd) => sum + Number(fd.maturityAmount), 0)
    + activeRDs.reduce((sum, rd) => sum + Number(rd.maturityAmount), 0);
  const maturingSoon = activeFDs.filter((fd) => {
    const days = daysUntil(fd.maturityDate);
    return days !== null && days > 0 && days <= 30;
  }).length;
  const activeCount = activeFDs.length + activeRDs.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {activeCount > 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="deposit-summary">
            {activeCount} active deposit{activeCount === 1 ? '' : 's'} · <INRDisplay amount={maturityValue} className="font-semibold text-foreground" /> at maturity
            {maturingSoon > 0 && (
              <> · <span className="font-semibold text-caution-ink">{maturingSoon} fixed deposit{maturingSoon === 1 ? '' : 's'} maturing within 30 days</span></>
            )}
          </p>
        ) : <span />}
      {!isViewingFamilyWide && (
        <div className="flex flex-wrap justify-end gap-2.5">
          <Button variant="outline" className="h-11" onClick={openAddRD}><Plus className="h-4 w-4 mr-1" /> Add RD</Button>
          <Button className="h-11" onClick={openAddFD}><Plus className="h-4 w-4 mr-1" /> Add FD</Button>
        </div>
      )}
      </div>

      <section aria-labelledby="fd-heading" className="space-y-3">
        <h2 id="fd-heading" className="eyebrow">Fixed deposits</h2>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {fds.length === 0 ? (
            <div className="col-span-full text-center py-12 border rounded-lg">
              <p className="font-medium">No Fixed Deposits added yet</p>
              <p className="text-sm text-muted-foreground mt-1">Track FD maturity dates and interest</p>
            </div>
          ) : fds.map((fd) => {
            const fdDaysToMaturity = daysUntil(fd.maturityDate);
            const progress = dateProgress(fd.startDate, fd.maturityDate);
            return (
              <div key={fd.id} data-card="" className="rounded-[18px] border border-border bg-card p-4">
                <div className="flex items-start justify-between">
                  <div className="flex min-w-0 gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-info/[0.12] text-info-ink">
                      <Landmark className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-semibold">{fd.bankName}</p>
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', statusClasses(fd.status))}>{fd.status}</span>
                        {renderOwnerBadge(fd.userName)}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{fd.interestRate}% · {fd.tenureMonths} months · {fd.interestPayoutType}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" onClick={() => openEditFD(fd)} title="Edit FD">
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => deleteFDMutation.mutate(fd.id)} title="Delete FD">
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div><p className="text-muted-foreground">Principal</p><INRDisplay amount={fd.principalAmount} className="font-semibold" /></div>
                  <div><p className="text-muted-foreground">At Maturity</p><INRDisplay amount={fd.maturityAmount} className="font-semibold text-success-ink" /></div>
                  <div><p className="text-muted-foreground">Start</p><p>{formatDate(fd.startDate)}</p></div>
                  <div><p className="text-muted-foreground">Maturity</p><p>{formatDate(fd.maturityDate)}</p></div>
                </div>
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-info" style={{ width: `${progress}%` }} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {fd.isTaxSaver && <span className="text-xs bg-success/[0.12] text-success-ink px-2 py-0.5 rounded-full">80C</span>}
                  {fd.tdsApplicable && <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full">TDS</span>}
                  {fdDaysToMaturity !== null && fdDaysToMaturity > 0 && fdDaysToMaturity <= 30 && <span className="text-xs bg-caution/[0.12] text-caution-ink px-2 py-0.5 rounded-full">Maturing soon</span>}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="rd-heading" className="space-y-3">
        <h2 id="rd-heading" className="eyebrow">Recurring deposits</h2>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rds.length === 0 ? (
            <div className="col-span-full text-center py-12 border rounded-lg">
              <p className="font-medium">No Recurring Deposits added yet</p>
            </div>
          ) : rds.map((rd) => {
            const progress = Math.min((rd.installmentsPaid / rd.tenureMonths) * 100, 100);
            return (
              <div key={rd.id} data-card="" className="rounded-[18px] border border-border bg-card p-4">
                <div className="flex items-start justify-between">
                  <div className="flex min-w-0 gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet/[0.12] text-violet-ink">
                      <CalendarDays className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-semibold">{rd.bankName}</p>
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', statusClasses(rd.status))}>{rd.status}</span>
                        {renderOwnerBadge(rd.userName)}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{rd.installmentsPaid}/{rd.tenureMonths} installments · {rd.interestRate}% p.a.</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" onClick={() => openEditRD(rd)} title="Edit RD">
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => deleteRDMutation.mutate(rd.id)} title="Delete RD">
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div><p className="text-muted-foreground">Monthly</p><INRDisplay amount={rd.monthlyInstallment} className="font-semibold" /></div>
                  <div><p className="text-muted-foreground">Deposited</p><INRDisplay amount={rd.totalDeposited} /></div>
                  <div><p className="text-muted-foreground">At Maturity</p><INRDisplay amount={rd.maturityAmount} className="text-success-ink font-semibold" /></div>
                  <div><p className="text-muted-foreground">Maturity</p><p>{formatDate(rd.maturityDate)}</p></div>
                </div>
                <div className="mt-4 h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className="h-full rounded-full bg-violet" style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">Started {formatDate(rd.startDate)}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Add/Edit FD Form */}
      {showFDForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-4">{editingFD ? 'Edit Fixed Deposit' : 'Add Fixed Deposit'}</h2>
            <form
              onSubmit={fdForm.handleSubmit((data) => {
                if (editingFD) updateFDMutation.mutate({ id: editingFD.id, data });
                else createFDMutation.mutate(data);
              })}
              className="space-y-4"
            >
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2 space-y-1"><Label required>Bank Name</Label><Input {...fdForm.register('bankName')} /></div>
                <div className="space-y-1"><Label required>Principal (₹)</Label><Input {...fdForm.register('principalAmount')} type="number" /></div>
                <div className="space-y-1"><Label required>Rate (% p.a.)</Label><Input {...fdForm.register('interestRate')} type="number" step="0.01" /></div>
                <div className="space-y-1"><Label required>Tenure (months)</Label><Input {...fdForm.register('tenureMonths')} type="number" /></div>
                <div className="space-y-1">
                  <Label required>Payout Type</Label>
                  <select {...fdForm.register('interestPayoutType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                    <option value="CUMULATIVE">Cumulative</option>
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label required>Status</Label>
                  <select {...fdForm.register('status')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                    <option value="ACTIVE">Active</option>
                    <option value="MATURED">Matured</option>
                    <option value="BROKEN">Broken</option>
                  </select>
                </div>
                <div className="space-y-1"><Label required>Start Date</Label><Input {...fdForm.register('startDate')} type="date" /></div>
                <div className="space-y-1"><Label required>Maturity Date</Label><Input {...fdForm.register('maturityDate')} type="date" /></div>
                <div className="col-span-2 space-y-1"><Label>Notes (optional)</Label><Input {...fdForm.register('notes')} placeholder="Optional" /></div>
              </div>
              <div className="flex gap-4">
                <label className="flex items-center gap-2"><input type="checkbox" {...fdForm.register('isTaxSaver')} className="rounded" /><span className="text-sm">Tax Saver FD (80C)</span></label>
                <label className="flex items-center gap-2"><input type="checkbox" {...fdForm.register('tdsApplicable')} className="rounded" /><span className="text-sm">TDS Applicable</span></label>
              </div>
              <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={closeFDForm}>Cancel</Button>
                <Button type="submit" disabled={createFDMutation.isPending || updateFDMutation.isPending}>
                  {createFDMutation.isPending || updateFDMutation.isPending ? 'Saving…' : editingFD ? 'Save FD' : 'Add FD'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add/Edit RD Form */}
      {showRDForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-4">{editingRD ? 'Edit Recurring Deposit' : 'Add Recurring Deposit'}</h2>
            <form
              onSubmit={rdForm.handleSubmit((data) => {
                if (editingRD) updateRDMutation.mutate({ id: editingRD.id, data });
                else createRDMutation.mutate(data);
              })}
              className="space-y-4"
            >
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2 space-y-1"><Label required>Bank Name</Label><Input {...rdForm.register('bankName')} placeholder="e.g. HDFC Bank" /></div>
                <div className="space-y-1"><Label required>Monthly Installment (₹)</Label><Input {...rdForm.register('monthlyInstallment')} type="number" /></div>
                <div className="space-y-1"><Label required>Rate (% p.a.)</Label><Input {...rdForm.register('interestRate')} type="number" step="0.01" /></div>
                <div className="space-y-1"><Label required>Tenure (months)</Label><Input {...rdForm.register('tenureMonths')} type="number" /></div>
                <div className="space-y-1">
                  <Label required>Status</Label>
                  <select {...rdForm.register('status')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                    <option value="ACTIVE">Active</option>
                    <option value="MATURED">Matured</option>
                    <option value="CLOSED">Closed</option>
                  </select>
                </div>
                <div className="space-y-1"><Label required>Start Date</Label><Input {...rdForm.register('startDate')} type="date" /></div>
                <div className="space-y-1"><Label required>Maturity Date</Label><Input {...rdForm.register('maturityDate')} type="date" /></div>
                <div className="col-span-2 space-y-1"><Label>Notes (optional)</Label><Input {...rdForm.register('notes')} placeholder="Optional" /></div>
              </div>
              <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={closeRDForm}>Cancel</Button>
                <Button type="submit" disabled={createRDMutation.isPending || updateRDMutation.isPending}>
                  {createRDMutation.isPending || updateRDMutation.isPending ? 'Saving…' : editingRD ? 'Save RD' : 'Add RD'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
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
