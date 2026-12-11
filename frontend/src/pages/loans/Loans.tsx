import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Landmark, Plus, Trash2, Edit2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { loansApi, type Loan, type AmortizationRow } from '@/api/loans';
import { assetsApi, ASSET_TYPES, VEHICLE_TYPES, FUEL_TYPES, type AssetType } from '@/api/assets';
import { investmentsApi } from '@/api/investments';
import { insuranceApi } from '@/api/insurance';
import { formatINRWhole } from '@/lib/indianFormat';
import { toDateInputValue, addMonths } from '@/lib/dateFormat';
import { emisDue, monthYear, ordinal, principalRepaidPct, upcomingEmiDates } from '@/lib/loanMaths';
import { cn } from '@/lib/utils';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import {
  LOAN_TYPES, firstEmiOf, loanLook, loanName, loanSubline, loanTitle, localDay,
} from '@/components/loans/loanDisplay';
import { PrepaymentSimulator } from '@/components/loans/PrepaymentSimulator';
import { NextEmisCard, YearlySplitCard } from '@/components/loans/ScheduleCards';
import { ScheduleDialog } from '@/components/loans/ScheduleDialog';
import { RecordPrepaymentDialog } from '@/components/loans/RecordPrepaymentDialog';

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

/** The asset kind a secured loan is normally held against, used to pre-select the type
 *  when creating one inline. A guess, not a constraint — the user can change it. */
function defaultAssetTypeFor(loanType: string): AssetType {
  if (loanType === 'HOME' || loanType === 'LAP') return 'PROPERTY';
  if (loanType === 'AUTO') return 'VEHICLE';
  if (loanType === 'GOLD') return 'GOLD';
  return 'OTHER';
}

/** Secured against collateral — the backend rejects these (422) without an assetId. */
const SECURED_LOAN_TYPES = ['HOME', 'AUTO', 'LAP', 'GOLD'];
export const isSecuredLoanType = (t: string) => SECURED_LOAN_TYPES.includes(t);

const ownerSchema = z.object({
  userId: z.string().min(1, 'Owner required'),
  sharePercent: z.coerce.number().positive('Share must be greater than 0').max(100, 'Share cannot exceed 100'),
});

const ownersSchema = z.array(ownerSchema).min(1, 'Add at least one owner').superRefine((owners, ctx) => {
  const seen = new Set<string>();
  owners.forEach((owner, index) => {
    if (seen.has(owner.userId)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Owner already added', path: [index, 'userId'] });
    }
    seen.add(owner.userId);
  });

  const total = owners.reduce((sum, owner) => sum + Number(owner.sharePercent || 0), 0);
  if (Math.abs(total - 100) > 0.01) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Owner shares must add up to 100%' });
  }
});

export const loanSchema = z.object({
  lenderName: z.string().min(1, 'Required'),
  loanAccountNumber: z.string().optional(),
  loanType: z.string(),
  principalAmount: z.coerce.number().positive(),
  outstandingBalance: z.coerce.number().min(0),
  interestRate: z.coerce.number().positive(),
  emiAmount: z.coerce.number().positive(),
  // Derived from firstEmiDate rather than typed. Still validated: it is what actually
  // gets stored as the recurring day-of-month.
  emiDate: z.coerce.number().int().min(1).max(28),
  tenureMonths: z.coerce.number().int().positive(),
  disbursementDate: z.string().min(1, 'Required'),
  endDate: z.string(),
  // Now a primary input. Every loan has a first EMI date, and making it explicit is what
  // lets the form derive emiDate, the end date and the pre-EMI amount.
  firstEmiDate: z.string().min(1, 'Required'),
  // NOT z.coerce.number(): that turns a cleared input's '' into 0, so editing a loan
  // with no pre-EMI wrote 0 over NULL and the dashboard then alerted "Pre-EMI ₹0 due".
  // Empty must stay empty.
  preEmiAmount: z.preprocess(
    (v) => (v === '' || v == null ? undefined : v),
    z.coerce.number().min(0).optional(),
  ),
  isTaxDeductible: z.boolean().default(false),
  section24bEligible: z.boolean().default(false),
  prepaymentChargesAmount: z.coerce.number().min(0).default(0),
  assetId: z.string().optional(),
  owners: ownersSchema,
}).superRefine((val, ctx) => {
  // emiDate is stored as a day-of-month capped at 28, because the 29th-31st do not exist
  // in every month. Since it is now derived from firstEmiDate, that cap has to be
  // explained at the field the user actually chose.
  if (val.firstEmiDate) {
    const day = new Date(val.firstEmiDate).getDate();
    if (day > 28) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['firstEmiDate'],
        message: `Pick a date on or before the 28th — not every month has a ${day}th, so the EMI could not recur.`,
      });
    }
  }
  // Mirrors the backend rule so the user sees it inline rather than as a 422.
  if (isSecuredLoanType(val.loanType) && !val.assetId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['assetId'],
      message: `A ${LOAN_TYPES[val.loanType] ?? val.loanType} is secured — link the asset it is held against`,
    });
  }
});

type LoanForm = z.infer<typeof loanSchema>;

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
function SelectedLoanCard({ loan, interestToPay, now, onEdit, onDelete }: {
  loan: Loan;
  /** Interest left on the backend's schedule; undefined while it loads. */
  interestToPay: number | undefined;
  now: Date;
  onEdit: () => void;
  onDelete: () => void;
}) {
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
          {/* The rate type (fixed or floating) is not stored, so the design's rate pill
              is left out rather than guessed. */}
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
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Loan | null>(null);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [showSchedule, setShowSchedule] = useState(false);
  const [showPrepayment, setShowPrepayment] = useState(false);
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;

  const { data: loans = [], isLoading } = useQuery({
    queryKey: ['loans', viewUserId],
    queryFn: () => loansApi.getAll(viewUserId),
  });

  const { data: assets = [] } = useQuery({
    queryKey: ['assets', viewUserId],
    queryFn: () => assetsApi.getAll(viewUserId),
  });

  // Secured loans require an asset. A property already gets its collateral Asset
  // auto-created the moment it's added on the RealEstate page (createRealEstate), so
  // this inline creator only needs to cover VEHICLE/GOLD/OTHER — the case where nothing
  // detailed exists yet. Defaults the new asset's type from the loan type, since that is
  // almost always what they want (a car loan is secured against a vehicle).
  const [showNewAsset, setShowNewAsset] = useState(false);
  const [newAsset, setNewAsset] = useState({
    name: '', value: '', assetType: 'OTHER' as AssetType, purchaseDate: '', vehicleType: '',
    registrationNumber: '', make: '', model: '', fuelType: '', insurancePolicyId: '',
  });
  /**
   * The detailed gold holding this asset stands for, when one already exists.
   *
   * Without it the asset counts toward net worth in its own right — and if the same gold
   * is also tracked as a holding, it is counted twice. The link is what tells net worth
   * to defer to the detailed record. PROPERTY has no equivalent picker here: every
   * RealEstate row already auto-links its own Asset on creation, so there is never an
   * unlinked property to pick from — the redundant manual step this used to require is
   * gone, not moved.
   */
  const [newAssetLinkId, setNewAssetLinkId] = useState('');

  const { data: linkableGold = [] } = useQuery({
    queryKey: ['gold', viewUserId],
    queryFn: () => investmentsApi.getGold(viewUserId ? { targetUserId: viewUserId } : undefined)
      .then((r) => r.holdings ?? []),
    enabled: showNewAsset && newAsset.assetType === 'GOLD',
  });

  // Same server-side-scoped pattern as linkableGold above — never an unscoped
  // family-wide fetch filtered client-side (see Assets.tsx's identical query for the
  // full reasoning: it would ship other members' sumAssured/policyNumber/nomineeName
  // into the browser just to filter it away).
  //
  // The VEHICLE filter happens AFTER the query, not inside queryFn: Insurance.tsx caches
  // the full, unfiltered list under this exact same key (['insurance', viewUserId]) —
  // reshaping the data inside queryFn would poison that shared cache entry with a
  // VEHICLE-only list for up to staleTime, silently dropping the user's other policies
  // from the Insurance page.
  // `?? user?.id`, not just `viewUserId`: an ADMIN with no member selected must not fall
  // through to an unscoped fetch (getInsurancePolicies returns EVERY family member's
  // policies for that case) — this form is already hidden in family-wide view
  // elsewhere, but the query itself shouldn't depend on that UI guard to stay scoped.
  const insurancePolicyOwnerId = viewUserId ?? user?.id;
  const { data: allInsurance = [], isError: isInsuranceError } = useQuery({
    queryKey: ['insurance', insurancePolicyOwnerId],
    queryFn: () => insuranceApi.getAll(insurancePolicyOwnerId ? { targetUserId: insurancePolicyOwnerId } : undefined),
    enabled: showNewAsset && newAsset.assetType === 'VEHICLE',
  });
  const linkableInsurance = allInsurance.filter((p) => p.policyType === 'VEHICLE');

  const createAssetMutation = useMutation({
    mutationFn: () => assetsApi.create({
      assetType: newAsset.assetType,
      name: newAsset.name.trim(),
      value: Number(newAsset.value) || 0,
      ...(newAsset.purchaseDate ? { purchaseDate: newAsset.purchaseDate } : {}),
      ...(newAsset.assetType === 'VEHICLE' ? {
        vehicleType: newAsset.vehicleType,
        ...(newAsset.registrationNumber ? { registrationNumber: newAsset.registrationNumber } : {}),
        ...(newAsset.make ? { make: newAsset.make } : {}),
        ...(newAsset.model ? { model: newAsset.model } : {}),
        ...(newAsset.fuelType ? { fuelType: newAsset.fuelType } : {}),
        ...(newAsset.insurancePolicyId ? { insurancePolicyId: newAsset.insurancePolicyId } : {}),
      } : {}),
      ...(newAssetLinkId && newAsset.assetType === 'GOLD' ? { goldHoldingId: newAssetLinkId } : {}),
    }, viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['report-networth'] });
      // A create here can change what a linked policy's "Covers:" list shows
      // on the Insurance page.
      qc.invalidateQueries({ queryKey: ['insurance'] });
      setValue('assetId', created.id, { shouldValidate: true });
      setShowNewAsset(false);
      setNewAsset({
        name: '', value: '', assetType: 'OTHER', purchaseDate: '', vehicleType: '',
        registrationNumber: '', make: '', model: '', fuelType: '', insurancePolicyId: '',
      });
      setNewAssetLinkId('');
    },
  });

  // A <select> cannot display a value it has no <option> for. A MEMBER's `members` list
  // is always empty (useMemberSelector fetches /admin/users with `enabled: isAdmin`), so
  // when a co-owner opened a shared loan the other owners' rows collapsed to blank and
  // saving silently reassigned the loan. Merging the loan's existing owners in keeps
  // edit lossless regardless of who is looking.
  //
  // NOTE: a MEMBER still cannot ADD a co-owner they do not already share a loan with —
  // there is no non-admin member-listing endpoint. RealEstate.tsx:67 has the identical
  // limitation, so this is a pre-existing product-wide gap rather than something the
  // loans work introduced. Fixing it needs a new endpoint and is filed separately.
  const ownerOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string }>();
    if (user) byId.set(user.id, { id: user.id, name: user.name });
    members.forEach((m) => byId.set(m.id, { id: m.id, name: m.name }));
    editing?.owners?.forEach((o) => {
      if (!byId.has(o.userId)) byId.set(o.userId, { id: o.userId, name: o.userName ?? 'Co-owner' });
    });
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [members, user, editing]);

  // Same problem for collateral: assets are scoped to the requester, so a co-owner never
  // receives the primary owner's asset and the picker rendered "Not secured" — which the
  // secured-loan rule then rejected, making every co-owned HOME/AUTO/LAP/GOLD loan
  // uneditable by anyone but its primary owner.
  const assetOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; assetType: string }>();
    // Excludes sold assets — securing a NEW loan against something already sold makes no
    // sense. The editing?.asset fallback below still shows an OLD loan's asset even if
    // it has since been sold, so editing that loan does not suddenly look unsecured.
    assets.filter((a) => !a.soldAt).forEach((a) => byId.set(a.id, { id: a.id, name: a.name, assetType: a.assetType }));
    if (editing?.asset && !byId.has(editing.asset.id)) {
      byId.set(editing.asset.id, {
        id: editing.asset.id, name: editing.asset.name, assetType: editing.asset.assetType,
      });
    }
    return Array.from(byId.values());
  }, [assets, editing]);
  const defaultOwnerId = () => viewUserId || user?.id || ownerOptions[0]?.id || '';

  const {
    register, handleSubmit, reset, setValue, control, watch, formState: { errors },
  } = useForm<LoanForm>({
    resolver: zodResolver(loanSchema),
    defaultValues: {
      loanType: 'HOME',
      isTaxDeductible: false,
      section24bEligible: false,
      prepaymentChargesAmount: 0,
      owners: [{ userId: '', sharePercent: 100 }],
    },
  });

  const ownerFields = useFieldArray({ control, name: 'owners' });
  const watchedOwners = watch('owners') ?? [];
  const ownerTotal = watchedOwners.reduce((sum, o) => sum + Number(o?.sharePercent || 0), 0);
  const watchedLoanType = watch('loanType');

  const getNextOwnerId = () =>
    ownerOptions.find((option) => !watchedOwners.some((o) => o?.userId === option.id))?.id ?? '';

  /**
   * Ask the backend to derive EMI, end date, pre-EMI and opening balance.
   *
   * CREATE MODE ONLY. Deliberately not gated on `dirtyFields`: startEdit uses
   * setValue() without { shouldDirty: true }, so dirtyFields is empty right after the
   * edit modal opens — a dirtyFields guard would let a principal edit silently
   * overwrite the real outstandingBalance and wipe years of repayment.
   */
  const autoFill = async () => {
    if (editing !== null) return;

    const principalAmount = Number(watch('principalAmount'));
    const interestRate = Number(watch('interestRate'));
    const tenureMonths = Number(watch('tenureMonths'));
    if (!(principalAmount > 0) || !(interestRate > 0) || !(tenureMonths > 0)) return;

    const disbursementDate = watch('disbursementDate');
    const firstEmiDate = watch('firstEmiDate');

    // emiDate is the recurring day-of-month, and the first EMI is by definition on that
    // day — so it is read off firstEmiDate rather than asked for a second time. Days past
    // the 28th are rejected by the schema, so nothing is clamped or silently changed here.
    if (firstEmiDate) {
      const day = new Date(firstEmiDate).getDate();
      if (day >= 1 && day <= 28) {
        setValue('emiDate', day, { shouldValidate: true });
      } else {
        // Past the 28th this value is never saved — the schema's superRefine blocks the
        // submit and explains why on the First EMI Date field. It still has to be a legal
        // number, because zod skips refinements when the BASE parse fails: leaving emiDate
        // unset would fail .max(28) first and swallow the explanation entirely.
        setValue('emiDate', 28, { shouldValidate: false });
      }
    }

    try {
      const derived = await loansApi.derive({
        principalAmount,
        interestRate,
        tenureMonths,
        ...(disbursementDate ? { disbursementDate } : {}),
        ...(firstEmiDate ? { firstEmiDate } : {}),
      });
      // Suggestions only — every field stays editable. A lender's real EMI rarely
      // matches the textbook figure to the paisa.
      if (derived.emiAmount != null) setValue('emiAmount', derived.emiAmount);
      if (derived.outstandingBalance != null) setValue('outstandingBalance', derived.outstandingBalance);
      if (derived.endDate) setValue('endDate', derived.endDate.slice(0, 10));
      if (derived.preEmiAmount != null) setValue('preEmiAmount', derived.preEmiAmount);
    } catch {
      // A derive failure must never block manual entry; the toast already reports it.
    }
  };

  /**
   * A cleared <input> serializes as `""`, not as an absent key. Sent verbatim, the
   * backend turned `firstEmiDate: ""` into an Invalid Date and `assetId: ""` into an FK
   * matching no row — both surfacing as a bare HTTP 500 that made every pre-existing
   * loan uneditable. The API boundary now normalizes these too; stripping them here as
   * well keeps the wire payload honest about what the user actually left blank.
   */
  const stripBlanks = (data: LoanForm): LoanForm => {
    const out: Record<string, unknown> = { ...data };
    for (const key of ['firstEmiDate', 'assetId', 'bankAccountId', 'loanAccountNumber'] as const) {
      if (out[key] === '') out[key] = null;
    }
    if (out.preEmiAmount === '' || Number.isNaN(out.preEmiAmount)) out.preEmiAmount = null;
    return out as LoanForm;
  };

  const createMutation = useMutation({
    mutationFn: (data: LoanForm) => loansApi.create(stripBlanks(data), viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['loans'] }); qc.invalidateQueries({ queryKey: ['report-networth'] }); setShowForm(false); reset(); },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: LoanForm }) => loansApi.update(id, stripBlanks(data)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['loans'] }); qc.invalidateQueries({ queryKey: ['report-networth'] }); setEditing(null); setShowForm(false); reset(); },
  });

  const deleteMutation = useMutation({
    mutationFn: loansApi.delete,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['report-networth'] });
    },
  });

  function startEdit(loan: Loan) {
    setEditing(loan);
    // Explicit reset, not Object.entries(loan).forEach(setValue): `owners` is an array
    // and `asset` an object, and pushing those through form fields corrupts the form.
    // RealEstate handles owners the same way.
    reset({
      lenderName: loan.lenderName,
      loanAccountNumber: loan.loanAccountNumber ?? '',
      loanType: loan.loanType,
      principalAmount: loan.principalAmount,
      outstandingBalance: loan.outstandingBalance,
      interestRate: loan.interestRate,
      emiAmount: loan.emiAmount,
      emiDate: loan.emiDate,
      tenureMonths: loan.tenureMonths,
      disbursementDate: loan.disbursementDate.slice(0, 10),
      endDate: loan.endDate.slice(0, 10),
      // Every loan predating the firstEmiDate column has NULL here, and the field is now
      // required — so editing an old loan would be blocked by a field the user never had
      // the chance to set. A null firstEmiDate already MEANS "one month after
      // disbursement": that is exactly the branch deriveEndDate takes when it is absent.
      // Filling it in makes the implicit value explicit and visible, rather than
      // demanding the user reconstruct it.
      firstEmiDate: loan.firstEmiDate
        ? loan.firstEmiDate.slice(0, 10)
        : toDateInputValue(addMonths(loan.disbursementDate, 1)),
      preEmiAmount: loan.preEmiAmount ?? undefined,
      isTaxDeductible: loan.isTaxDeductible,
      section24bEligible: loan.section24bEligible,
      prepaymentChargesAmount: loan.prepaymentChargesAmount ?? 0,
      assetId: loan.assetId ?? '',
      owners: loan.owners?.length
        ? loan.owners.map((o) => ({ userId: o.userId, sharePercent: Number(o.sharePercent) }))
        : [{ userId: defaultOwnerId(), sharePercent: 100 }],
    } as LoanForm);
    setShowForm(true);
  }

  function startCreate() {
    setEditing(null);
    reset({
      loanType: 'HOME',
      isTaxDeductible: false,
      section24bEligible: false,
      prepaymentChargesAmount: 0,
      owners: [{ userId: defaultOwnerId(), sharePercent: 100 }],
    } as LoanForm);
    setShowForm(true);
  }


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
            <Button variant="outline" className="h-11" onClick={() => setShowPrepayment(true)}>
              Record prepayment
            </Button>
          )}
          {!isViewingFamilyWide && (
            <Button className="h-11" onClick={startCreate}>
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
            onAction={isViewingFamilyWide ? undefined : startCreate}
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
              onEdit={() => startEdit(selected)}
              onDelete={() => deleteMutation.mutate(selected.id)}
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

      {showPrepayment && (
        <RecordPrepaymentDialog
          loans={activeLoans}
          initialLoanId={selected && !selected.closedAt ? selected.id : undefined}
          onClose={() => setShowPrepayment(false)}
        />
      )}

      {showForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-4">{editing ? 'Edit Loan' : 'Add Loan'}</h2>
            <form onSubmit={handleSubmit((data) => editing ? updateMutation.mutate({ id: editing.id, data }) : createMutation.mutate(data))} className="space-y-4">
              <div className="pt-2">
                <p className="text-sm font-semibold">Loan basics</p>
                <p className="text-xs text-muted-foreground mb-3">Who the loan is with, and what secures it.</p>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label required htmlFor="loan-loanType">Loan Type</Label>
                    <select {...register('loanType')} id="loan-loanType" className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      {Object.entries(LOAN_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label required htmlFor="loan-lenderName">Lender Name</Label>
                    <Input {...register('lenderName')} id="loan-lenderName" placeholder="HDFC Bank, SBI…" />
                    {errors.lenderName && <p className="text-xs text-destructive">{errors.lenderName.message}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label required={isSecuredLoanType(watchedLoanType)} htmlFor="loan-assetId">Secured Against</Label>
                    <select {...register('assetId')} id="loan-assetId" className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      <option value="">
                        {isSecuredLoanType(watchedLoanType) ? 'Select an asset…' : 'Not secured'}
                      </option>
                      {assetOptions.map((a) => (
                        <option key={a.id} value={a.id}>{a.name} ({ASSET_TYPES[a.assetType as AssetType] ?? a.assetType})</option>
                      ))}
                    </select>
                    {errors.assetId && <p className="text-xs text-destructive">{errors.assetId.message}</p>}

                    {!showNewAsset && (
                      <button
                        type="button"
                        className="text-xs text-primary underline"
                        onClick={() => {
                          setNewAsset((prev) => ({ ...prev, assetType: defaultAssetTypeFor(watchedLoanType) }));
                          setShowNewAsset(true);
                        }}
                      >
                        + Add a new asset
                      </button>
                    )}

                    {showNewAsset && (
                      <div className="rounded-md border p-3 space-y-2">
                        <div className="space-y-1">
                          <Label htmlFor="new-asset-name" required>Asset name</Label>
                          <Input
                            id="new-asset-name"
                            value={newAsset.name}
                            placeholder="Honda City, Flat 3B…"
                            onChange={(e) => setNewAsset((p) => ({ ...p, name: e.target.value }))}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label htmlFor="new-asset-type">Type</Label>
                            <select
                              id="new-asset-type"
                              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                              value={newAsset.assetType}
                              onChange={(e) => setNewAsset((p) => ({ ...p, assetType: e.target.value as AssetType }))}
                            >
                              {Object.entries(ASSET_TYPES).map(([k, label]) => (
                                <option key={k} value={k}>{label}</option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="new-asset-value">Current value (₹)</Label>
                            <Input
                              id="new-asset-value"
                              type="number"
                              value={newAsset.value}
                              onChange={(e) => setNewAsset((p) => ({ ...p, value: e.target.value }))}
                            />
                          </div>
                        </div>

                        {newAsset.assetType === 'PROPERTY' && (
                          <p className="text-xs text-muted-foreground">
                            Already added on the Real Estate tab? It's already listed in
                            "Secured Against" above — only add one here if this property
                            isn't tracked there, or you'll end up with a duplicate that
                            counts twice toward net worth.
                          </p>
                        )}

                        {newAsset.assetType === 'VEHICLE' && (
                          <div className="space-y-1">
                            <Label htmlFor="new-asset-vehicle-type" required>Vehicle type</Label>
                            <select
                              id="new-asset-vehicle-type"
                              value={newAsset.vehicleType}
                              onChange={(e) => setNewAsset((p) => ({ ...p, vehicleType: e.target.value }))}
                              className="w-full h-9 rounded-md border bg-background px-3 text-sm"
                            >
                              <option value="">Select…</option>
                              {Object.entries(VEHICLE_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                            </select>
                          </div>
                        )}

                        {newAsset.assetType === 'VEHICLE' && (
                          <>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <Label htmlFor="new-asset-make">Make (optional)</Label>
                                <Input
                                  id="new-asset-make"
                                  value={newAsset.make}
                                  onChange={(e) => setNewAsset((p) => ({ ...p, make: e.target.value }))}
                                />
                              </div>
                              <div className="space-y-1">
                                <Label htmlFor="new-asset-model">Model (optional)</Label>
                                <Input
                                  id="new-asset-model"
                                  value={newAsset.model}
                                  onChange={(e) => setNewAsset((p) => ({ ...p, model: e.target.value }))}
                                />
                              </div>
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor="new-asset-registration">Registration number (optional)</Label>
                              <Input
                                id="new-asset-registration"
                                value={newAsset.registrationNumber}
                                onChange={(e) => setNewAsset((p) => ({ ...p, registrationNumber: e.target.value }))}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor="new-asset-fuel-type">Fuel type (optional)</Label>
                              <select
                                id="new-asset-fuel-type"
                                value={newAsset.fuelType}
                                onChange={(e) => setNewAsset((p) => ({ ...p, fuelType: e.target.value }))}
                                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
                              >
                                <option value="">Select…</option>
                                {Object.entries(FUEL_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                              </select>
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor="new-asset-insurance">Insurance policy (optional)</Label>
                              <select
                                id="new-asset-insurance"
                                value={newAsset.insurancePolicyId}
                                onChange={(e) => setNewAsset((p) => ({ ...p, insurancePolicyId: e.target.value }))}
                                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
                              >
                                <option value="">Not linked</option>
                                {linkableInsurance.map((p) => (
                                  <option key={p.id} value={p.id}>{p.providerName} · {p.policyName}</option>
                                ))}
                              </select>
                              {isInsuranceError && (
                                <p className="text-xs text-destructive">Couldn't load insurance policies.</p>
                              )}
                            </div>
                          </>
                        )}

                        <div className="space-y-1">
                          <Label htmlFor="new-asset-purchase-date">Purchase date (optional)</Label>
                          <Input
                            id="new-asset-purchase-date"
                            type="date"
                            value={newAsset.purchaseDate}
                            onChange={(e) => setNewAsset((p) => ({ ...p, purchaseDate: e.target.value }))}
                          />
                        </div>

                        {/* Without this link the asset counts toward net worth in its own
                            right. If the same gold is also tracked as a holding, it is
                            then counted twice — so say which record this stands for, or
                            say it is new. PROPERTY has no equivalent here: every
                            RealEstate row auto-links its own Asset on creation now. */}
                        {newAsset.assetType === 'GOLD' && (
                          <div className="space-y-1">
                            <Label htmlFor="new-asset-link">Already tracked as a gold holding?</Label>
                            <select
                              id="new-asset-link"
                              value={newAssetLinkId}
                              onChange={(e) => setNewAssetLinkId(e.target.value)}
                              className="w-full h-9 rounded-md border bg-background px-3 text-sm"
                            >
                              <option value="">No — count it separately</option>
                              {linkableGold.map((g: { id: string; description?: string; quantityGrams: number }) => (
                                <option key={g.id} value={g.id}>
                                  {g.description || 'Gold'} — {g.quantityGrams}g
                                </option>
                              ))}
                            </select>
                            <p className="text-xs text-muted-foreground">
                              Linking it avoids counting the same thing twice in net worth.
                            </p>
                          </div>
                        )}

                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={
                              !newAsset.name.trim()
                              || (newAsset.assetType === 'VEHICLE' && !newAsset.vehicleType)
                              || createAssetMutation.isPending
                            }
                            onClick={() => createAssetMutation.mutate()}
                          >
                            {createAssetMutation.isPending ? 'Saving…' : 'Save asset'}
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => setShowNewAsset(false)}>
                            Cancel
                          </Button>
                        </div>
                        {createAssetMutation.isError && (
                          <p className="text-xs text-destructive">Could not save the asset. Please try again.</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-2">
                <p className="text-sm font-semibold">Loan terms</p>
                <p className="text-xs text-muted-foreground mb-3">These five drive everything below — fill them in and the rest is worked out for you.</p>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label required htmlFor="loan-principalAmount">Principal Amount (₹)</Label>
                    <Input {...register('principalAmount', { onBlur: autoFill })} id="loan-principalAmount" type="number" />
                  </div>
                  <div className="space-y-1">
                    <Label required htmlFor="loan-interestRate">Interest Rate (% p.a.)</Label>
                    <Input {...register('interestRate', { onBlur: autoFill })} id="loan-interestRate" type="number" step="0.01" />
                  </div>
                  <div className="space-y-1">
                    <Label required htmlFor="loan-tenureMonths">Tenure (months)</Label>
                    <Input {...register('tenureMonths', { onBlur: autoFill })} id="loan-tenureMonths" type="number" />
                  </div>
                  <div className="space-y-1">
                    <Label required htmlFor="loan-disbursementDate">Disbursement Date</Label>
                    <Input {...register('disbursementDate', { onBlur: autoFill })} id="loan-disbursementDate" type="date" />
                  </div>
                    <div className="space-y-1">
                      <Label required htmlFor="loan-firstEmiDate">First EMI Date</Label>
                      <Input {...register('firstEmiDate', { onBlur: autoFill })} id="loan-firstEmiDate" type="date" />
                      {/* Without this the 1-28 rule rejects the form with nothing on screen
                          explaining why — the user would just find Save doing nothing. */}
                      {errors.firstEmiDate && <p className="text-xs text-destructive">{errors.firstEmiDate.message}</p>}
                      <p className="text-xs text-muted-foreground">Sets the day EMIs recur on. The gap from disbursement is the pre-EMI period.</p>
                    </div>
                </div>
              </div>

              <div className="pt-2">
                <p className="text-sm font-semibold">Calculated</p>
                <p className="text-xs text-muted-foreground mb-3">Worked out from the terms above. Adjust any of them if your lender's figures differ — a real EMI is often a rupee or two off the textbook amount, and the outstanding balance will be lower than the principal on a loan you have already been paying.</p>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label required htmlFor="loan-emiAmount">EMI Amount (₹)</Label>
                    <Input {...register('emiAmount')} id="loan-emiAmount" type="number" />
                  </div>
                  <div className="space-y-1">
                    <Label required htmlFor="loan-emiDate">EMI Date (1-28)</Label>
                    <Input {...register('emiDate')} id="loan-emiDate" type="number" min="1" max="28" />
                  </div>
                  <div className="space-y-1">
                    <Label required htmlFor="loan-endDate">End Date</Label>
                    <Input {...register('endDate')} id="loan-endDate" type="date" />
                  </div>
                  <div className="space-y-1">
                    <Label required htmlFor="loan-outstandingBalance">Outstanding Balance (₹)</Label>
                    <Input {...register('outstandingBalance')} id="loan-outstandingBalance" type="number" />
                    {!editing && (
                      <p className="text-xs text-muted-foreground">Defaults to the principal — edit if the loan is already part-repaid.</p>
                    )}
                  </div>
                    <div className="space-y-1">
                      <Label htmlFor="loan-preEmiAmount">Pre-EMI Amount (₹, optional)</Label>
                      <Input {...register('preEmiAmount')} id="loan-preEmiAmount" type="number" step="0.01" />
                      <p className="text-xs text-muted-foreground">Interest accruing between disbursement and the first EMI.</p>
                    </div>
                </div>
              </div>

              <div className="pt-2">
                <p className="text-sm font-semibold">Optional details</p>
                <div className="mb-3" />
                <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="loan-loanAccountNumber">Loan Account Number (optional)</Label>
                      <Input {...register('loanAccountNumber')} id="loan-loanAccountNumber" placeholder="Optional" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="loan-prepaymentChargesAmount">Prepayment Charges (₹, optional)</Label>
                      <Input {...register('prepaymentChargesAmount')} id="loan-prepaymentChargesAmount" type="number" step="0.01" />
                      <p className="text-xs text-muted-foreground">A flat fee, not a percentage.</p>
                    </div>
                </div>
              </div>


              {/* Owners — mirrors the RealEstate co-ownership editor. */}
              <div className="space-y-2 border-t pt-4">
                <div className="flex items-center justify-between">
                  <Label required>Owners</Label>
                  <span className={`text-xs ${Math.abs(ownerTotal - 100) <= 0.01 ? 'text-muted-foreground' : 'text-destructive'}`}>
                    Total {ownerTotal || 0}%
                  </span>
                </div>
                <div className="space-y-2">
                  {ownerFields.fields.map((field, index) => (
                    <div key={field.id} className="grid grid-cols-[1fr_120px_32px] gap-2 items-start">
                      <div>
                        <select
                          {...register(`owners.${index}.userId`)}
                          aria-label={`Owner ${index + 1}`}
                          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                        >
                          <option value="">Select owner</option>
                          {ownerOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                        </select>
                        {errors.owners?.[index]?.userId && (
                          <p className="text-xs text-destructive mt-1">{errors.owners[index]?.userId?.message}</p>
                        )}
                      </div>
                      <div>
                        <Input
                          {...register(`owners.${index}.sharePercent`)}
                          aria-label={`Share ${index + 1}`}
                          type="number" min="0" max="100" step="0.01" placeholder="%"
                        />
                        {errors.owners?.[index]?.sharePercent && (
                          <p className="text-xs text-destructive mt-1">{errors.owners[index]?.sharePercent?.message}</p>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={ownerFields.fields.length === 1}
                        onClick={() => ownerFields.remove(index)}
                        title="Remove owner"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
                {errors.owners?.message && <p className="text-xs text-destructive">{errors.owners.message}</p>}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => ownerFields.append({ userId: getNextOwnerId(), sharePercent: 0 })}
                >
                  <Plus className="h-4 w-4 mr-1" /> Add Owner
                </Button>
              </div>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" {...register('isTaxDeductible')} className="rounded" />
                  <span className="text-sm">Tax Deductible</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" {...register('section24bEligible')} className="rounded" />
                  <span className="text-sm">Section 24(b) — Home Loan Interest</span>
                </label>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" onClick={() => { setShowForm(false); setEditing(null); reset(); }}>Cancel</Button>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                  {editing ? 'Update' : 'Add'} Loan
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
