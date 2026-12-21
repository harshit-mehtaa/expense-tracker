import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { noteUnlinkedPayments } from '@/lib/holderLinks';
import { invalidateNetWorth } from '@/lib/queryInvalidation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import {
  loansApi, type Loan, type LoanRateType, type RateBenchmark, type RateChangeAdjust, type RateResetRule,
} from '@/api/loans';
import { assetsApi, ASSET_TYPES, type AssetType } from '@/api/assets';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { formatINRWhole } from '@/lib/indianFormat';
import { toDateInputValue } from '@/lib/dateFormat';
import { formatAccountOption } from '@/lib/accountFormat';
import { amortise, emisDue, MAX_SCHEDULE_MONTHS, monthYear } from '@/lib/loanMaths';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import {
  ADJUST_LABELS, BENCHMARK_LABELS, RATE_TYPE_LABELS, RESET_LABELS, firstEmiOf, loanLook, localDay,
} from './loanDisplay';
import { NewAssetForm } from './NewAssetForm';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/** Secured against collateral — the backend rejects these (422) without an assetId. */
const SECURED_LOAN_TYPES = ['HOME', 'AUTO', 'LAP', 'GOLD'];
export const isSecuredLoanType = (t: string) => SECURED_LOAN_TYPES.includes(t);

/** The type tiles, in the design's order and words. */
const TYPE_TILES: Array<{ value: string; label: string }> = [
  { value: 'HOME', label: 'Home' },
  { value: 'AUTO', label: 'Car' },
  { value: 'PERSONAL', label: 'Personal' },
  { value: 'EDUCATION', label: 'Education' },
  { value: 'GOLD', label: 'Gold' },
  { value: 'LAP', label: 'Against property' },
  { value: 'BUSINESS', label: 'Business' },
  { value: 'OTHER', label: 'Other' },
];

/**
 * The two tax flags a loan stores, offered as one choice. Only 24(b) is worked out by
 * the Tax Centre; "Another deduction" marks the loan deductible without claiming 24(b).
 */
const TAX_BENEFITS = {
  NONE: { label: 'None', isTaxDeductible: false, section24bEligible: false },
  SECTION_24B: { label: '24(b) interest and 80C principal', isTaxDeductible: true, section24bEligible: true },
  OTHER: { label: 'Another deduction (e.g. 80E)', isTaxDeductible: true, section24bEligible: false },
} as const;
type TaxBenefit = keyof typeof TAX_BENEFITS;

function taxBenefitOf(loan: Pick<Loan, 'isTaxDeductible' | 'section24bEligible'>): TaxBenefit {
  if (loan.section24bEligible) return 'SECTION_24B';
  return loan.isTaxDeductible ? 'OTHER' : 'NONE';
}

const defaultTaxBenefit = (loanType: string): TaxBenefit => (loanType === 'HOME' ? 'SECTION_24B' : 'NONE');

const ownerSchema = z.object({
  userId: z.string().min(1),
  sharePercent: z.coerce.number<number>().positive('Each borrower needs a share').max(100, 'Share cannot exceed 100'),
});

const ownersSchema = z.array(ownerSchema).min(1, 'Choose who borrowed it').superRefine((owners, ctx) => {
  const total = owners.reduce((sum, o) => sum + Number(o.sharePercent || 0), 0);
  if (Math.abs(total - 100) > 0.01) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Shares must add up to 100%' });
});

/** A number that must be typed: blank, or not a number, says `message`. */
const requiredNumber = (message: string) => z.preprocess(
  (v) => (v === '' || v == null ? undefined : v),
  z.coerce.number<number>({ error: message }).positive(message),
);

/** A typed number, or undefined when left blank. */
const optionalNumber = z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number<number>().optional());

export const loanSchema = z.object({
  loanType: z.string(),
  lenderName: z.string().trim().min(1, 'Enter the lender'),
  owners: ownersSchema,
  principalAmount: requiredNumber('Enter the amount borrowed'),
  tenureMonths: z.coerce.number<number>().int().min(1, 'Pick the tenure').max(MAX_SCHEDULE_MONTHS),
  firstEmiDate: z.string().min(1, 'Pick the first EMI date'),
  bankAccountId: z.string().optional(),
  rateType: z.enum(['FIXED', 'FLOATING', 'FIXED_THEN_FLOATING']),
  interestRate: requiredNumber('Enter the rate').pipe(z.number().max(50, 'At most 50%')),
  fixedUntil: z.string().optional(),
  rateBenchmark: z.enum(['REPO', 'MCLR', 'TBILL', 'OTHER']),
  rateSpread: optionalNumber.refine((n) => n === undefined || (n >= 0 && n <= 20), 'Between 0 and 20'),
  rateResetRule: z.enum(['ON_BENCHMARK_CHANGE', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']),
  rateChangeAdjust: z.enum(['KEEP_EMI', 'KEEP_TENURE']),
  emiAmount: requiredNumber('Enter the EMI the bank charges'),
  outstandingBalance: optionalNumber,
  assetId: z.string().optional(),
  taxBenefit: z.enum(['NONE', 'SECTION_24B', 'OTHER']),
  loanAccountNumber: z.string().optional(),
  prepaymentChargesAmount: optionalNumber.refine((n) => n === undefined || n >= 0, 'Must be at least 0'),
}).superRefine((val, ctx) => {
  if (val.rateType === 'FIXED_THEN_FLOATING' && !val.fixedUntil) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fixedUntil'], message: 'Say until when the rate is fixed' });
  }
  // Mirrors the backend rule so it shows at the field rather than as a 422.
  if (isSecuredLoanType(val.loanType) && !val.assetId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['assetId'], message: 'A secured loan needs the asset it is held against' });
  }
  if (val.outstandingBalance !== undefined && (val.outstandingBalance < 0 || val.outstandingBalance > val.principalAmount)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['outstandingBalance'], message: 'Between 0 and the amount borrowed' });
  }
});

export type LoanForm = z.infer<typeof loanSchema>;
export type LoanFormInput = z.input<typeof loanSchema>;
type LoanValues = LoanForm;

const today = () => toDateInputValue(new Date());

/** yyyy-mm-dd, `months` calendar months from `day`, clamped to the month's end. */
function shiftMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const first = new Date(y, m - 1 + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return toDateInputValue(new Date(first.getFullYear(), first.getMonth(), Math.min(d, last)));
}

/** "2029-12" → the month's last day, the last day the fixed rate holds. */
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return toDateInputValue(new Date(y, m, 0));
}

/** Equal shares that add up to exactly 100, the remainder on the first. */
function equalShares(ids: string[]): Array<{ userId: string; sharePercent: number }> {
  const each = Math.floor((100 / ids.length) * 100) / 100;
  const first = Math.round((100 - each * (ids.length - 1)) * 100) / 100;
  return ids.map((userId, i) => ({ userId, sharePercent: i === 0 ? first : each }));
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function borrowersLabel(owners: Array<{ userId: string }>, names: Map<string, string>): string {
  const list = owners.map((o) => firstName(names.get(o.userId) ?? 'Co-borrower'));
  if (list.length === 0) return 'Choose';
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(', ')} & ${list[list.length - 1]}`;
}

function defaults(ownerId: string, loan: Loan | null): LoanForm {
  if (!loan) {
    return {
      loanType: 'HOME', lenderName: '', owners: [{ userId: ownerId, sharePercent: 100 }],
      principalAmount: '' as unknown as number, tenureMonths: 240, firstEmiDate: '', bankAccountId: '',
      rateType: 'FLOATING', interestRate: '' as unknown as number, fixedUntil: '', rateBenchmark: 'REPO',
      rateSpread: undefined, rateResetRule: 'ON_BENCHMARK_CHANGE', rateChangeAdjust: 'KEEP_EMI',
      emiAmount: '' as unknown as number, outstandingBalance: undefined, assetId: '',
      taxBenefit: 'SECTION_24B', loanAccountNumber: '', prepaymentChargesAmount: undefined,
    };
  }
  return {
    loanType: loan.loanType,
    lenderName: loan.lenderName,
    owners: loan.owners?.length
      ? loan.owners.map((o) => ({ userId: o.userId, sharePercent: Number(o.sharePercent) }))
      : [{ userId: loan.userId || ownerId, sharePercent: 100 }],
    principalAmount: loan.principalAmount,
    tenureMonths: loan.tenureMonths,
    firstEmiDate: toDateInputValue(firstEmiOf(loan)),
    bankAccountId: loan.bankAccountId ?? '',
    // A loan that predates rate types was never asked: floating is what most are.
    rateType: loan.rateType ?? 'FLOATING',
    interestRate: loan.interestRate,
    fixedUntil: loan.fixedUntil ? toDateInputValue(localDay(loan.fixedUntil)).slice(0, 7) : '',
    rateBenchmark: loan.rateBenchmark ?? 'REPO',
    rateSpread: loan.rateSpread ?? undefined,
    rateResetRule: loan.rateResetRule ?? 'ON_BENCHMARK_CHANGE',
    rateChangeAdjust: loan.rateChangeAdjust ?? 'KEEP_EMI',
    emiAmount: loan.emiAmount,
    outstandingBalance: loan.outstandingBalance,
    assetId: loan.assetId ?? '',
    taxBenefit: taxBenefitOf(loan),
    loanAccountNumber: loan.loanAccountNumber ?? '',
    prepaymentChargesAmount: loan.prepaymentChargesAmount || undefined,
  };
}

/**
 * Add or edit a loan: the type, who it is with and who borrowed it, how much over how
 * long, its rate terms, and what it is for. The EMI and end date are worked out by the
 * server; a loan already running asks what is still owed today. On edit the rate is
 * locked — a change to it goes through "Record a rate change", which keeps its history.
 */
export function LoanFormDialog({ loan, targetUserId, ownerOptions, onClose }: {
  /** The loan being edited; null to add one. */
  loan: Loan | null;
  /** Whose loan it is, when an admin is acting for a member. */
  targetUserId?: string;
  /** Who can be a borrower. */
  ownerOptions: Array<{ id: string; name: string }>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const editing = loan !== null;
  const ownerId = targetUserId ?? user?.id ?? ownerOptions[0]?.id ?? '';

  const {
    register, handleSubmit, setValue, watch, formState: { errors, dirtyFields },
  } = useForm<LoanFormInput, unknown, LoanForm>({
    resolver: zodResolver(loanSchema),
    defaultValues: defaults(ownerId, loan),
  });

  const [showBorrowers, setShowBorrowers] = useState(false);
  const [showNewAsset, setShowNewAsset] = useState(false);
  const [endDate, setEndDate] = useState<string | null>(loan ? loan.endDate.slice(0, 10) : null);

  const v = watch();
  const owners = v.owners ?? [];
  const names = useMemo(() => new Map(ownerOptions.map((o) => [o.id, o.name])), [ownerOptions]);
  const ownerTotal = owners.reduce((s, o) => s + Number(o.sharePercent || 0), 0);
  const secured = isSecuredLoanType(v.loanType);
  const firstEmiDay = v.firstEmiDate ? Number(v.firstEmiDate.slice(8, 10)) : null;
  const alreadyRunning = !!v.firstEmiDate && v.firstEmiDate < today();
  const originalFirstEmi = useMemo(() => (loan ? toDateInputValue(firstEmiOf(loan)) : ''), [loan]);
  const firstEmiChanged = editing && v.firstEmiDate !== originalFirstEmi;

  // The primary borrower's accounts: EMIs leave their account.
  const accountOwner = loan?.userId ?? ownerId;
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', accountOwner],
    queryFn: () => api.get<{ data: any[] }>('/accounts', { params: { userId: accountOwner } }).then((r) => r.data.data),
    enabled: !!accountOwner,
  });
  const { data: assets = [] } = useQuery({
    queryKey: ['assets', targetUserId],
    queryFn: () => assetsApi.getAll(targetUserId),
  });
  // Sold assets cannot secure a new loan; the loan's own asset stays listed even if sold,
  // and so does one a co-owner cannot otherwise see.
  const assetOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; assetType: string }>();
    assets.filter((a) => !a.soldAt).forEach((a) => byId.set(a.id, { id: a.id, name: a.name, assetType: a.assetType }));
    if (loan?.asset && !byId.has(loan.asset.id)) byId.set(loan.asset.id, { id: loan.asset.id, name: loan.asset.name, assetType: loan.asset.assetType });
    return Array.from(byId.values());
  }, [assets, loan]);

  // EMI and end date from the server, as the terms are filled in. On edit only the end
  // date moves (and only when the tenure or first EMI does): the EMI and balance there
  // are the bank's real figures, never replaced by a textbook one.
  const principal = Number(v.principalAmount);
  const rate = Number(v.interestRate);
  const tenure = Number(v.tenureMonths);
  const disbursementDate = v.firstEmiDate ? shiftMonths(v.firstEmiDate, -1) : '';
  const termsChanged = !editing || firstEmiChanged || tenure !== loan?.tenureMonths;
  const deriveKey = [principal, rate, tenure, disbursementDate];
  const derived = useQuery({
    queryKey: ['loan-derive', ...deriveKey],
    queryFn: () => loansApi.derive({ principalAmount: principal, interestRate: rate, tenureMonths: tenure, disbursementDate }),
    enabled: principal > 0 && rate > 0 && tenure > 0 && !!disbursementDate && termsChanged,
    retry: false,
  });
  useEffect(() => {
    const d = derived.data;
    if (!d) return;
    if (d.endDate) setEndDate(d.endDate.slice(0, 10));
    if (!editing && d.emiAmount != null && !dirtyFields.emiAmount) setValue('emiAmount', d.emiAmount);
  }, [derived.data, editing, dirtyFields.emiAmount, setValue]);
  // Terms changed and then changed back: the saved end date holds again, not the one
  // worked out for the terms in between.
  useEffect(() => {
    if (editing && !termsChanged) setEndDate(loan ? loan.endDate.slice(0, 10) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, termsChanged]);
  // A save while the EMI and end date are being worked out would send the old terms' figures.
  const deriving = termsChanged && derived.isFetching;

  // A loan entered mid-life: what the schedule says is left, until the user says
  // otherwise. Overstating it would overstate the debt and the 24(b) interest.
  const emi = Number(v.emiAmount);
  const scheduled = useMemo(() => {
    if (editing || !alreadyRunning || !(principal > 0 && rate > 0 && emi > 0 && tenure > 0)) return null;
    const paid = emisDue(localDay(v.firstEmiDate), new Date(), tenure);
    if (paid === 0) return principal;
    const steps = amortise(principal, rate, emi);
    if (!steps) return null;
    return Math.round(steps[Math.min(paid, steps.length) - 1]?.closingBalance ?? 0);
  }, [editing, alreadyRunning, principal, rate, emi, tenure, v.firstEmiDate]);
  useEffect(() => {
    if (scheduled != null && !dirtyFields.outstandingBalance) setValue('outstandingBalance', scheduled);
  }, [scheduled, dirtyFields.outstandingBalance, setValue]);

  const setOwners = (next: Array<{ userId: string; sharePercent: number }>) =>
    setValue('owners', next, { shouldValidate: !!errors.owners, shouldDirty: true });
  const toggleBorrower = (id: string) => {
    const ids = owners.some((o) => o.userId === id)
      ? owners.filter((o) => o.userId !== id).map((o) => o.userId)
      : [...owners.map((o) => o.userId), id];
    setOwners(ids.length ? equalShares(ids) : []);
  };

  const pickType = (type: string) => {
    setValue('loanType', type, { shouldValidate: !!errors.assetId });
    if (!editing && !dirtyFields.taxBenefit) setValue('taxBenefit', defaultTaxBenefit(type));
  };

  const save = useMutation({
    mutationFn: (data: LoanValues) => {
      const fixed = data.rateType === 'FIXED';
      const tax = TAX_BENEFITS[data.taxBenefit];
      const body: Record<string, unknown> = {
        loanType: data.loanType,
        lenderName: data.lenderName.trim(),
        owners: data.owners,
        principalAmount: data.principalAmount,
        tenureMonths: data.tenureMonths,
        emiAmount: data.emiAmount,
        endDate: endDate ?? loan?.endDate.slice(0, 10),
        bankAccountId: data.bankAccountId || null,
        rateType: data.rateType,
        fixedUntil: data.rateType === 'FIXED_THEN_FLOATING' && data.fixedUntil ? monthEnd(data.fixedUntil) : null,
        rateBenchmark: fixed ? null : data.rateBenchmark,
        rateSpread: fixed ? null : data.rateSpread ?? null,
        rateResetRule: fixed ? null : data.rateResetRule,
        rateChangeAdjust: fixed ? null : data.rateChangeAdjust,
        assetId: data.assetId || null,
        isTaxDeductible: tax.isTaxDeductible,
        section24bEligible: tax.section24bEligible,
        loanAccountNumber: data.loanAccountNumber?.trim() || undefined,
        prepaymentChargesAmount: data.prepaymentChargesAmount ?? 0,
      };
      // The first EMI fixes the schedule: the loan starts a month before it, with no
      // pre-EMI gap, and EMIs recur on its day (the 28th at most, as every month has one).
      if (!editing || firstEmiChanged) {
        Object.assign(body, {
          disbursementDate,
          firstEmiDate: null,
          preEmiAmount: null,
          emiDate: Math.min(Number(data.firstEmiDate.slice(8, 10)), 28),
        });
      }
      if (!editing) {
        body.interestRate = data.interestRate;
        body.outstandingBalance = alreadyRunning ? data.outstandingBalance ?? data.principalAmount : data.principalAmount;
        return loansApi.create(body, targetUserId ? { targetUserId } : undefined);
      }
      if (data.outstandingBalance !== undefined) body.outstandingBalance = data.outstandingBalance;
      return loansApi.update(loan.id, body);
    },
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      invalidateNetWorth(qc);
      if (loan) qc.invalidateQueries({ queryKey: ['loan-amort', loan.id] });
      const unlinked = noteUnlinkedPayments(qc, saved?.unlinkedPayments);
      toast({ title: editing ? 'Loan updated' : 'Loan added', ...(unlinked ? { description: unlinked } : {}), variant: 'success' });
      onClose();
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Could not save the loan', variant: 'error' }),
  });

  const totalInterest = emi > 0 && tenure > 0 && principal > 0 ? Math.max(emi * tenure - principal, 0) : null;
  const fixedUntilLabel = v.fixedUntil ? monthYear(localDay(`${v.fixedUntil}-01`)) : null;
  const tenureOptions = useMemo(() => {
    const years = Array.from({ length: 30 }, (_, i) => i + 1).map((y) => ({ value: y * 12, label: `${y} year${y === 1 ? '' : 's'} · ${y * 12} months` }));
    // A loan saved with an odd number of months keeps it.
    const cur = Number(v.tenureMonths);
    if (cur > 0 && cur % 12 !== 0) years.push({ value: cur, label: `${cur} months` });
    return years.sort((a, b) => a.value - b.value);
  }, [v.tenureMonths]);

  const rateLabel = v.rateType === 'FIXED' ? 'Rate' : v.rateType === 'FLOATING' ? 'Rate today' : 'Fixed rate';
  const floats = v.rateType !== 'FIXED';

  return (
    <Dialog
      title={editing ? 'Edit loan' : 'Add loan'}
      subtitle="We work out the EMI and schedule for you"
      onClose={onClose}
      onSubmit={handleSubmit((data) => save.mutate(data))}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        {/* The end date comes from the server: no loan is sent without one. */}
        <Button type="submit" disabled={save.isPending || deriving || (!editing && derived.isError)}>{save.isPending ? 'Saving…' : editing ? 'Save loan' : 'Add loan'}</Button>
      </>}
    >
      <div className="flex flex-col gap-2">
        <span id="loan-type" className="text-[13px] font-semibold text-subtle">Type of loan</span>
        <div role="group" aria-labelledby="loan-type" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TYPE_TILES.map((t, i) => {
            const Icon = loanLook(t.value).icon;
            const on = v.loanType === t.value;
            return (
              <button
                key={t.value}
                type="button"
                aria-pressed={on}
                data-autofocus={i === 0 ? '' : undefined}
                onClick={() => pickType(t.value)}
                className={cn(
                  'flex h-11 items-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-colors',
                  on ? 'border-2 border-primary bg-primary/[0.06] text-primary-text' : 'border-border-strong bg-card hover:bg-muted',
                )}
              >
                {t.value !== 'OTHER' && <Icon className="h-4 w-4" aria-hidden="true" />}
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3.5">
        <Field id="loan-lender" label="Lender" required error={errors.lenderName?.message}>
          <input id="loan-lender" {...register('lenderName')} placeholder="HDFC Bank" className={FIELD} aria-invalid={!!errors.lenderName || undefined} />
        </Field>
        <Field id="loan-borrowers" label="Borrowers" required error={errors.owners?.message ?? errors.owners?.root?.message}>
          <button
            id="loan-borrowers"
            type="button"
            aria-expanded={showBorrowers}
            aria-controls="loan-borrowers-panel"
            onClick={() => setShowBorrowers((s) => !s)}
            className={cn(FIELD, 'text-left')}
          >
            {borrowersLabel(owners, names)}
          </button>
        </Field>
        <Field id="loan-principal" label="Amount borrowed" required error={errors.principalAmount?.message}>
          <AmountInput id="loan-principal" {...register('principalAmount')} invalid={!!errors.principalAmount} placeholder="0" />
        </Field>
      </div>

      {showBorrowers && (
        <fieldset id="loan-borrowers-panel" className="-mt-2 flex flex-col gap-2 rounded-xl border border-border p-3">
          <legend className="sr-only">Borrowers and their shares</legend>
          {ownerOptions.map((o) => {
            const index = owners.findIndex((x) => x.userId === o.id);
            const on = index >= 0;
            return (
              <div key={o.id} className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={on} onChange={() => toggleBorrower(o.id)} className="h-4 w-4 accent-primary" />
                  {o.name}
                </label>
                {on && owners.length > 1 && (
                  <input
                    aria-label={`${o.name}’s share`}
                    type="number" min="0" max="100" step="0.01"
                    {...register(`owners.${index}.sharePercent` as const)}
                    className={cn(FIELD, 'h-9 w-24 text-right')}
                  />
                )}
              </div>
            );
          })}
          {owners.length > 1 && (
            <p className={cn('text-xs', Math.abs(ownerTotal - 100) <= 0.01 ? 'text-muted-foreground' : 'text-destructive')}>
              Shares total {Math.round(ownerTotal * 100) / 100}%
            </p>
          )}
        </fieldset>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3.5">
        <Field id="loan-tenure" label="Tenure" required error={errors.tenureMonths?.message}>
          <select id="loan-tenure" {...register('tenureMonths')} className={FIELD}>
            {tenureOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field
          id="loan-first-emi"
          label="First EMI on"
          required
          error={errors.firstEmiDate?.message}
          hint={firstEmiDay && firstEmiDay > 28 ? 'EMIs on the 28th: not every month has a later day' : undefined}
        >
          <input id="loan-first-emi" type="date" {...register('firstEmiDate')} className={FIELD} aria-invalid={!!errors.firstEmiDate || undefined} />
        </Field>
        <Field id="loan-account" label="EMI paid from">
          <select id="loan-account" {...register('bankAccountId')} className={FIELD}>
            <option value="">Not set</option>
            {accounts.map((a: any) => <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>)}
          </select>
        </Field>
      </div>

      {!editing && alreadyRunning && (
        <Field
          id="loan-owed"
          label="Still owed today"
          required
          className="sm:max-w-[226px]"
          hint="From the schedule; change it to what your bank says"
          error={errors.outstandingBalance?.message}
        >
          <AmountInput id="loan-owed" {...register('outstandingBalance')} invalid={!!errors.outstandingBalance} />
        </Field>
      )}

      <hr className="border-border" />

      <div className="flex flex-col gap-3.5">
        <h3 className="text-sm font-bold">Interest rate</h3>
        <Segmented<LoanRateType>
          label="Rate type"
          value={v.rateType}
          onChange={(t) => setValue('rateType', t, { shouldDirty: true })}
          options={(Object.keys(RATE_TYPE_LABELS) as LoanRateType[]).map((t) => ({ value: t, label: RATE_TYPE_LABELS[t] }))}
        />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-3.5">
          <Field
            id="loan-rate"
            label={rateLabel}
            required
            error={errors.interestRate?.message}
            hint={editing ? 'To change it, use Record a rate change on the loan' : undefined}
          >
            <div className="relative">
              <input
                id="loan-rate"
                inputMode="decimal"
                {...register('interestRate')}
                readOnly={editing}
                aria-readonly={editing || undefined}
                placeholder="8.50"
                className={cn(FIELD, 'pr-8')}
                aria-invalid={!!errors.interestRate || undefined}
              />
              <span aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
            </div>
          </Field>
          {v.rateType === 'FIXED_THEN_FLOATING' && (
            <Field id="loan-fixed-until" label="Fixed until" required error={errors.fixedUntil?.message}>
              <input id="loan-fixed-until" type="month" {...register('fixedUntil')} className={FIELD} aria-invalid={!!errors.fixedUntil || undefined} />
            </Field>
          )}
        </div>
        {v.rateType === 'FIXED' && (
          <p className="-mt-1.5 text-xs text-muted-foreground">
            Even a fixed rate can be reset by the bank under its terms. If that happens, use Record a rate change on the loan.
          </p>
        )}
        {v.rateType === 'FIXED_THEN_FLOATING' && fixedUntilLabel && (
          <p className="-mt-1.5 text-xs text-muted-foreground">After {fixedUntilLabel} it becomes floating as set below.</p>
        )}
        {floats && <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3.5">
            <Field id="loan-benchmark" label="Linked to">
              <select id="loan-benchmark" {...register('rateBenchmark')} className={FIELD}>
                {(Object.keys(BENCHMARK_LABELS) as RateBenchmark[]).map((b) => <option key={b} value={b}>{BENCHMARK_LABELS[b]}</option>)}
              </select>
            </Field>
            <Field id="loan-spread" label="Bank’s margin over it" error={errors.rateSpread?.message}>
              <input id="loan-spread" inputMode="decimal" {...register('rateSpread')} placeholder="2.75" className={FIELD} />
            </Field>
            <Field id="loan-reset" label="Resets">
              <select id="loan-reset" {...register('rateResetRule')} className={FIELD}>
                {(Object.keys(RESET_LABELS) as RateResetRule[]).map((r) => <option key={r} value={r}>{RESET_LABELS[r]}</option>)}
              </select>
            </Field>
          </div>
          <Field id="loan-adjust" label="If the rate changes" className="sm:max-w-[226px]">
            <select id="loan-adjust" {...register('rateChangeAdjust')} className={FIELD}>
              {(Object.keys(ADJUST_LABELS) as RateChangeAdjust[]).map((a) => <option key={a} value={a}>{ADJUST_LABELS[a]}</option>)}
            </select>
          </Field>
        </>}

        <section aria-label="What it costs" className="flex flex-wrap gap-x-7 gap-y-3 rounded-2xl bg-primary/[0.08] px-[18px] py-4">
          {[
            { label: 'EMI', value: emi > 0 ? rupees(emi) : '—' },
            { label: 'Total interest', value: totalInterest != null ? rupees(totalInterest) : '—' },
            ...(v.rateType === 'FIXED_THEN_FLOATING' ? [{ label: 'Rate locked till', value: fixedUntilLabel ?? '—' }] : []),
            ...(endDate ? [{ label: 'Ends', value: monthYear(localDay(endDate)) }] : []),
          ].map((t) => (
            <div key={t.label} className="flex flex-col gap-0.5">
              <span className="text-xs text-subtle">{t.label}</span>
              <span className="figure text-[22px] leading-tight tracking-[-0.02em] text-primary-text">{t.value}</span>
            </div>
          ))}
        </section>
        {derived.isError && (
          <p role="alert" className="-mt-2 flex items-center gap-2 text-xs text-destructive">
            Couldn’t work out the EMI and end date.
            <button type="button" onClick={() => derived.refetch()} className="font-bold underline">Retry</button>
          </p>
        )}
        {errors.emiAmount && !derived.isError && (
          <p role="alert" className="-mt-2 text-xs text-destructive">{errors.emiAmount.message} under More details.</p>
        )}
      </div>

      <hr className="border-border" />

      <div className="flex flex-col gap-3.5">
        <h3 className="text-sm font-bold">Links and tax</h3>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-3.5">
          <Field id="loan-asset" label="For" required={secured} optional={!secured} error={errors.assetId?.message}>
            <select id="loan-asset" {...register('assetId')} className={FIELD} aria-invalid={!!errors.assetId || undefined}>
              <option value="">{secured ? 'Choose what it is for' : 'Nothing in particular'}</option>
              {assetOptions.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({ASSET_TYPES[a.assetType as AssetType] ?? a.assetType})</option>
              ))}
            </select>
            {!showNewAsset && (
              <button type="button" className="self-start text-xs font-semibold text-primary-text hover:underline" onClick={() => setShowNewAsset(true)}>
                + Add a new asset
              </button>
            )}
          </Field>
          <Field id="loan-tax" label="Tax benefit">
            <select id="loan-tax" {...register('taxBenefit')} className={FIELD}>
              {(Object.keys(TAX_BENEFITS) as TaxBenefit[]).map((t) => <option key={t} value={t}>{TAX_BENEFITS[t].label}</option>)}
            </select>
          </Field>
        </div>
        {showNewAsset && (
          // Its own small form inside the loan's: Enter in it must not submit the loan.
          <div onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); }}>
          <NewAssetForm
            loanType={v.loanType}
            targetUserId={targetUserId}
            insuranceOwnerId={targetUserId ?? user?.id}
            onCreated={(id) => { setValue('assetId', id, { shouldValidate: true }); setShowNewAsset(false); }}
            onCancel={() => setShowNewAsset(false)}
          />
          </div>
        )}
      </div>

      <details className="group rounded-xl border border-border px-4 py-3" open={!!errors.emiAmount || undefined}>
        <summary className="cursor-pointer text-sm font-semibold">More details</summary>
        <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3.5">
          <Field id="loan-emi" label="EMI the bank charges" hint="Worked out for you; change it if your bank’s differs">
            <AmountInput id="loan-emi" {...register('emiAmount')} invalid={!!errors.emiAmount} />
          </Field>
          {editing && (
            <Field id="loan-outstanding" label="Still owed today" error={errors.outstandingBalance?.message}>
              <AmountInput id="loan-outstanding" {...register('outstandingBalance')} invalid={!!errors.outstandingBalance} />
            </Field>
          )}
          <Field id="loan-number" label="Loan account number" optional>
            <input id="loan-number" {...register('loanAccountNumber')} className={FIELD} />
          </Field>
          <Field id="loan-prepay-charge" label="Prepayment charge" optional hint="A flat fee, not a percentage" error={errors.prepaymentChargesAmount?.message}>
            <AmountInput id="loan-prepay-charge" {...register('prepaymentChargesAmount')} />
          </Field>
        </div>
      </details>
    </Dialog>
  );
}
