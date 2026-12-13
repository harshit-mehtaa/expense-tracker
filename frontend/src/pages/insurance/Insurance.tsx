import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Shield, Plus, Phone, User, Car } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { insuranceApi, type InsurancePolicy, type PolicyNomination } from '@/api/insurance';
import { assetsApi } from '@/api/assets';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/dateFormat';
import { formatINR, formatINRWhole } from '@/lib/indianFormat';
import { monthYear } from '@/lib/loanMaths';
import { useFY } from '@/contexts/FYContext';
import { PremiumCalendar } from '@/components/insurance/PremiumCalendar';
import {
  GROUP_LOOK, STATUS_LOOK, annualPremium, coverAmount, coverGroup, firstName, policyStatus,
  taxChips, typeIcon, typeNoun, yearlyPremiums, type CoverGroup,
} from '@/components/insurance/insuranceDisplay';
import { PageHeader } from '@/components/shared/PageHeader';
import { FYSelect } from '@/components/shared/FYSelect';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { EmptyState } from '@/components/shared/EmptyState';
import { AddPolicyDialog } from '@/components/insurance/AddPolicyDialog';
import { ModalScope } from '@/hooks/useModal';


const POLICY_TYPE_LABELS: Record<string, string> = {
  TERM_LIFE: 'Term Life', ENDOWMENT: 'Endowment', ULIP: 'ULIP',
  WHOLE_LIFE: 'Whole Life', HEALTH: 'Health / Mediclaim', SUPER_TOP_UP: 'Super Top-Up',
  CRITICAL_ILLNESS: 'Critical Illness', PERSONAL_ACCIDENT: 'Personal Accident',
  VEHICLE: 'Vehicle', HOME: 'Home', TRAVEL: 'Travel',
};

const FREQ_LABELS: Record<string, string> = {
  MONTHLY: 'Monthly', QUARTERLY: 'Quarterly', HALF_YEARLY: 'Half-Yearly',
  ANNUALLY: 'Annually', SINGLE: 'Single Premium',
};

const policySchema = z.object({
  policyType: z.string(),
  providerName: z.string().min(1, 'Required'),
  policyNumber: z.string().min(1, 'Required'),
  policyName: z.string().min(1, 'Required'),
  sumAssured: z.coerce.number<number>().positive(),
  premiumAmount: z.coerce.number<number>().positive(),
  premiumFrequency: z.string(),
  // A blank input posts '' — z.coerce.number<number>() reads that as Number('') === 0 BEFORE
  // .optional() ever runs, so leaving this genuinely-optional field blank failed
  // .min(1) with no visible error message (this component never rendered one for this
  // field) and silently blocked every submit.
  //
  // Preprocesses to `null`, not `undefined`: this form always sends every field (never
  // a partial diff), so an `undefined` here would be dropped by JSON.stringify and the
  // backend's partial (`patchOf`) PUT would read the key as "not sent" (no change) rather
  // than "cleared" — silently leaving a stale value in place. `null` survives
  // serialization and the backend now accepts it as an explicit clear
  // (backend/src/routes/insurance.ts).
  premiumDueDate: z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.union([z.number().int().min(1).max(31), z.null()]),
  ),
  startDate: z.string(),
  endDate: z.string().optional(),
  agentName: z.string().optional(),
  agentContact: z.string().optional(),
  is80cEligible: z.boolean().default(false),
  is80dEligible: z.boolean().default(false),
  isForParents: z.boolean().default(false),
  notes: z.string().optional(),
});

type PolicyForm = z.infer<typeof policySchema>;
type PolicyFormInput = z.input<typeof policySchema>;

interface Owner { name: string; color?: string | null }

/** "Ananya" for a single nominee, "Ananya 50% · Papa 50%" for several. */
function nominationText(n: PolicyNomination): string {
  if (n.status === 'NOT_APPLICABLE' || n.nominees.length === 0) return 'none';
  const names = n.nominees.length === 1
    ? n.nominees[0].name
    : n.nominees.map((x) => `${x.name} ${Number(x.sharePercent)}%`).join(' · ');
  return n.status === 'NEEDS_UPDATE' ? `${names} (needs updating)` : names;
}

/** Each person's share of a group's cover, "Asha ₹2 Cr · Ravi ₹1 Cr", biggest first. */
function coverSplit(policies: InsurancePolicy[], ownerOf: (p: InsurancePolicy) => Owner): string {
  const byOwner = new Map<string, number>();
  for (const p of policies) {
    // Only the policyholder is stored, not who is insured; a parents' policy is theirs.
    const who = p.isForParents ? 'Parents' : firstName(ownerOf(p).name) || 'Unknown';
    byOwner.set(who, (byOwner.get(who) ?? 0) + p.sumAssured);
  }
  return [...byOwner.entries()].sort((a, b) => b[1] - a[1]).map(([who, sum]) => `${who} ${coverAmount(sum, true)}`).join(' · ');
}

/** Who provides the cover, "Star Health · LIC"; the policy names are on the cards below. */
function providers(policies: InsurancePolicy[]): string {
  return [...new Set(policies.map((p) => p.providerName).filter(Boolean))].join(' · ');
}

const TILE_GROUPS: CoverGroup[] = ['life', 'health', 'vehicle', 'home'];

/** One cover tile: the group's total sum assured and what it is made of. */
function CoverTile({ group, policies, ownerOf, manyOwners }: {
  group: CoverGroup;
  policies: InsurancePolicy[];
  ownerOf: (p: InsurancePolicy) => Owner;
  manyOwners: boolean;
}) {
  const look = GROUP_LOOK[group];
  const total = policies.reduce((s, p) => s + p.sumAssured, 0);
  let detail: string;
  if (policies.length === 0) detail = 'No policy yet';
  else if (group === 'vehicle') {
    const vehicles = policies.flatMap((p) => p.assets ?? []).filter((a) => !a.soldAt).map((a) => a.name);
    detail = vehicles.length ? vehicles.join(' · ') : providers(policies);
  } else if (manyOwners) detail = coverSplit(policies, ownerOf);
  else detail = providers(policies);
  return (
    <div data-card="" className="flex min-w-0 flex-col gap-1 rounded-[18px] border border-border bg-card px-5 py-[18px]">
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <span aria-hidden="true" className={cn('h-2 w-2 rounded-[3px]', look.solid)} />{look.label}
      </span>
      <span className="font-display text-[26px] font-semibold tracking-[-0.02em]">
        {policies.length === 0 ? '—' : `${coverAmount(total)}${group === 'vehicle' ? ' IDV' : ''}`}
      </span>
      <span className="truncate text-xs text-muted-foreground" title={detail}>{detail}</span>
    </div>
  );
}

function PolicyCard({ policy, owner, now, onEdit }: {
  policy: InsurancePolicy;
  owner: Owner;
  now: Date;
  onEdit: () => void;
}) {
  const group = coverGroup(policy.policyType);
  const look = GROUP_LOOK[group];
  const Icon = typeIcon(policy.policyType);
  const status = policyStatus(policy, now);
  const statusLook = STATUS_LOOK[status.kind];
  const yearly = annualPremium(policy);
  const chips = taxChips(policy);
  const cover = `${coverAmount(policy.sumAssured)}${group === 'vehicle' ? ' IDV' : ' cover'}`;
  const paidNote = policy.isPaid && policy.lastPaidDate
    ? `Paid via a linked transaction on ${formatDate(policy.lastPaidDate)}${policy.lastPaidAmount != null ? ` for ${formatINR(policy.lastPaidAmount)}` : ''}`
    : undefined;
  return (
    <article data-card="" className="flex min-w-0 flex-col gap-3.5 rounded-3xl border border-border bg-card p-[22px]">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className={cn('flex h-10 w-10 flex-none items-center justify-center rounded-xl', look.soft)}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          {/* The name opens the policy: editing, and deleting from inside the dialog. */}
          <button type="button" onClick={onEdit} className="truncate text-left font-bold hover:underline focus-visible:underline">
            {policy.policyName}
          </button>
          <span className="truncate text-xs text-muted-foreground">
            {cover} · {policy.providerName}{policy.endDate ? ` · till ${monthYear(new Date(policy.endDate))}` : ''}
          </span>
        </div>
        <MemberAvatar name={owner.name} color={owner.color} />
        <span className="sr-only">Owner: {owner.name}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <span className="text-lg font-bold tabular-nums">
          {yearly === null ? `₹${formatINRWhole(policy.premiumAmount)} single premium` : `₹${formatINRWhole(yearly)} / year`}
        </span>
        <span title={paidNote} className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', statusLook.pill)}>
          {statusLook.dot && <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', statusLook.dot)} />}
          {status.label}
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {chips.length === 0 ? (
          <span className="rounded-full bg-track px-2.5 py-1 text-xs font-semibold text-muted-foreground">No tax benefit</span>
        ) : chips.map((c) => (
          <span key={c} className="inline-flex items-center gap-1.5 rounded-full bg-violet/[0.12] px-2.5 py-1 text-xs font-semibold text-violet-ink">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-violet" />{c}
          </span>
        ))}
      </div>
      {(policy.nomination || policy.agentContact || (policy.assets && policy.assets.length > 0)) && (
        <div className="space-y-1 text-xs text-muted-foreground">
          {policy.assets && policy.assets.length > 0 && (() => {
            const assets = policy.assets;
            return (
              <div className="flex items-start gap-1">
                <Car aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
                <span className="flex flex-wrap items-center gap-1">
                  Covers:
                  {assets.map((a, i) => (
                    <span key={a.id} className="inline-flex items-center gap-1">
                      {a.name}
                      {a.registrationNumber && <span>({a.registrationNumber})</span>}
                      {a.soldAt && (
                        <span className="rounded-full bg-track px-2 py-0.5 font-medium text-subtle">
                          Sold {formatDate(a.soldAt)}
                        </span>
                      )}
                      {i < assets.length - 1 && ','}
                    </span>
                  ))}
                </span>
              </div>
            );
          })()}
          {policy.nomination && (
            <div className="flex items-center gap-1">
              <User aria-hidden="true" className="h-3 w-3" /> Nominee: {nominationText(policy.nomination)}
              {' · '}<Link to="/settings?tab=nominees" className="font-semibold text-primary-text hover:underline">Nominees</Link>
            </div>
          )}
          {policy.agentContact && (
            <div className="flex items-center gap-1"><Phone aria-hidden="true" className="h-3 w-3" /> {policy.agentContact}</div>
          )}
        </div>
      )}
    </article>
  );
}

export default function InsurancePage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [showForm, setShowForm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<InsurancePolicy | null>(null);
  const [selectedVehicleIds, setSelectedVehicleIds] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const { user } = useAuth();
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;

  const { data: policies = [], isLoading } = useQuery({
    queryKey: ['insurance', viewUserId],
    queryFn: () => insuranceApi.getAll(viewUserId ? { targetUserId: viewUserId } : undefined),
  });


  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<PolicyFormInput, unknown, PolicyForm>({
    resolver: zodResolver(policySchema),
    defaultValues: { policyType: 'TERM_LIFE', premiumFrequency: 'ANNUALLY', is80cEligible: false, is80dEligible: false, isForParents: false },
  });
  const watchedPolicyType = watch('policyType');

  // Who the candidate vehicle list must belong to — the policy's actual owner (not
  // necessarily the requester, e.g. an ADMIN editing a member's policy from family-wide
  // view). Mirrors Assets.tsx's own policyOwnerId pattern for its (reciprocal)
  // insurance picker.
  const assetOwnerId = editing?.userId ?? viewUserId ?? user?.id;
  const { data: allAssets = [], isError: isAssetsError } = useQuery({
    queryKey: ['assets', assetOwnerId],
    queryFn: () => assetsApi.getAll(assetOwnerId),
    enabled: showForm && watchedPolicyType === 'VEHICLE',
  });
  // Sold vehicles are hidden from NEW candidates (mirrors Loans.tsx's own asset
  // picker) but a vehicle already selected stays visible/unlinkable — selling a car
  // after it was linked shouldn't make it impossible to remove the link here.
  const candidateVehicles = allAssets.filter(
    (a) => a.assetType === 'VEHICLE' && (!a.soldAt || selectedVehicleIds.includes(a.id)),
  );

  function toggleVehicle(id: string) {
    setSelectedVehicleIds((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  }

  // A create/update/delete here can each change what a linked vehicle asset shows
  // (provider/policy name on update, the link itself on delete) — every mutation
  // invalidates ['assets'] too, not just delete, so the Assets page never lags.
  const invalidateInsurance = () => {
    qc.invalidateQueries({ queryKey: ['insurance'] });
    qc.invalidateQueries({ queryKey: ['assets'] });
  };

  // Neither mutation closes the form / invalidates caches in its own onSuccess — that
  // now happens once, at the end of onSubmit's full orchestration below, after any
  // vehicle link/unlink reconciliation has also completed. Only onError stays here
  // (belt-and-suspenders alongside onSubmit's own try/catch).
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: PolicyForm }) => insuranceApi.update(id, data),
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Failed to update policy', variant: 'error' }),
  });

  const deleteMutation = useMutation({
    mutationFn: insuranceApi.delete,
    onSuccess: () => {
      invalidateInsurance();
      toast({ title: 'Policy deleted' });
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Failed to delete policy', variant: 'error' }),
  });

  function startEdit(policy: InsurancePolicy) {
    setEditing(policy);
    // `assets` isn't a form field — it's a nested array, not a scalar the resolver can
    // validate — so it's excluded here rather than swept in by the blanket setValue loop.
    // Nor is `nomination`: it is edited on Family settings → Nominees.
    const { assets: _assets, nomination: _nomination, ...formFields } = policy;
    Object.entries(formFields).forEach(([k, v]) => setValue(k as any, v ?? ''));
    setValue('startDate', policy.startDate.slice(0, 10));
    if (policy.endDate) setValue('endDate', policy.endDate.slice(0, 10));
    setSelectedVehicleIds(policy.assets?.map((a) => a.id) ?? []);
    setShowForm(true);
  }

  // Vehicle link/unlink isn't part of the InsurancePolicy record — Asset owns the FK
  // (Asset.insurancePolicyId) — so it's reconciled here via the existing, already-
  // validated PUT /api/assets/:id, not folded into the policy create/update payload.
  //
  // Order matters for exactly one reason: insuranceService's updateInsurancePolicy
  // 409s if the policyType is changing AWAY from VEHICLE while linked assets still
  // exist (checked against a fresh DB read, not the request body) — so those unlinks
  // must complete BEFORE that specific policy PUT, or a coherent "deselect everything,
  // then switch away from VEHICLE" edit would falsely 409. Staying VEHICLE doesn't
  // have this hazard, so an unlink failure there is reported but doesn't block the
  // policy save. Every unlink/link phase always attempts every item (Promise.allSettled,
  // never an early-abort loop) so a later failure can never hide an earlier success.
  async function onSubmit(data: PolicyForm) {
    setIsSaving(true);
    try {
      const originalVehicleIds = editing?.assets?.map((a) => a.id) ?? [];
      const targetVehicleIds = data.policyType === 'VEHICLE' ? selectedVehicleIds : [];
      const toUnlink = originalVehicleIds.filter((id) => !targetVehicleIds.includes(id));
      const toLink = targetVehicleIds.filter((id) => !originalVehicleIds.includes(id));

      if (toUnlink.length > 0) {
        const results = await Promise.allSettled(
          toUnlink.map((id) => assetsApi.update(id, { insurancePolicyId: '' })),
        );
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) {
          if (data.policyType !== 'VEHICLE') {
            toast({
              title: `Could not unlink ${failed} of ${toUnlink.length} vehicle(s) — policy not saved`,
              variant: 'error',
            });
            return;
          }
          toast({ title: `Could not unlink ${failed} of ${toUnlink.length} vehicle(s)`, variant: 'warning' });
        }
      }

      // The form only edits; AddPolicyDialog adds.
      const savedPolicy = await updateMutation.mutateAsync({ id: editing!.id, data });

      if (toLink.length > 0) {
        const results = await Promise.allSettled(
          toLink.map((id) => assetsApi.update(id, { insurancePolicyId: savedPolicy.id })),
        );
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) {
          toast({
            title: `Policy saved, but ${failed} of ${toLink.length} vehicle link(s) failed`,
            variant: 'warning',
          });
        }
      }

      setEditing(null);
      setShowForm(false);
      setSelectedVehicleIds([]);
      reset();
    } catch {
      // updateMutation's own onError already toasts the specific
      // message; this just prevents an unhandled rejection from mutateAsync (which
      // still rejects even with onError defined) from escaping RHF's handleSubmit.
    } finally {
      // Any phase above may have already changed server state (a partial unlink, a
      // saved policy, a partial link) even when this function returns early or
      // throws — invalidate unconditionally so neither the Insurance nor Assets page
      // is left showing data the server no longer agrees with.
      invalidateInsurance();
      setIsSaving(false);
    }
  }

  const { selectedFY } = useFY();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const now = new Date();

  // The policy list is the owner's (or everyone's, family-wide): the member list gives
  // names and avatar colours; the API's userName covers anyone it does not list.
  function ownerOf(p: InsurancePolicy): Owner {
    const m = members.find((x) => x.id === p.userId);
    if (m) return { name: m.name, color: m.colorTag };
    const own = p.userId === user?.id ? user?.name : undefined;
    return { name: p.userName || own || 'Unknown' };
  }
  const manyOwners = new Set(policies.map((p) => p.userId)).size > 1;
  // "Asha term" when several people's policies share the calendar; just "Term" otherwise.
  const calendarLabel = (p: InsurancePolicy) => {
    const noun = typeNoun(p.policyType);
    return manyOwners ? `${firstName(ownerOf(p).name)} ${noun}` : noun.charAt(0).toUpperCase() + noun.slice(1);
  };
  // An ended policy is no longer cover, and its premium is no longer paid.
  const inForce = policies.filter((p) => policyStatus(p, now).kind !== 'ended');
  const yearly = yearlyPremiums(inForce);

  function openAdd() {
    closeForm(); setAdding(true);
  }
  function closeForm() {
    setShowForm(false); setEditing(null); setSelectedVehicleIds([]); setConfirmDelete(false); reset();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${policies.length} ${policies.length === 1 ? 'policy' : 'policies'} · ₹${formatINRWhole(yearly)} in premiums a year`}
        title="Insurance"
        actions={<>
          {/* The mock has no FY picker, but the premium calendar is per FY and this is
              the only way to look at another year's. */}
          <FYSelect />
          {!isViewingFamilyWide && (
            <Button className="h-11" onClick={openAdd}>
              <Plus aria-hidden="true" className="mr-2 h-4 w-4" /> Add policy
            </Button>
          )}
        </>}
      />

      {isLoading ? (
        <div className="py-12 text-center text-muted-foreground">Loading policies…</div>
      ) : policies.length === 0 ? (
        <EmptyState
          icon={Shield}
          title="No insurance policies added yet"
          description="Add your first policy to track premiums and cover."
          actionLabel={isViewingFamilyWide ? undefined : 'Add policy'}
          onAction={isViewingFamilyWide ? undefined : openAdd}
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {TILE_GROUPS.map((g) => (
              <CoverTile
                key={g}
                group={g}
                policies={inForce.filter((p) => coverGroup(p.policyType) === g)}
                ownerOf={ownerOf}
                manyOwners={manyOwners}
              />
            ))}
          </div>

          <PremiumCalendar policies={policies} fy={selectedFY} now={now} labelOf={calendarLabel} />

          <section aria-labelledby="policies-heading" className="flex flex-col gap-3.5">
            <h2 id="policies-heading" className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Policies</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {policies.map((policy) => (
                <PolicyCard
                  key={policy.id}
                  policy={policy}
                  owner={ownerOf(policy)}
                  now={now}
                  onEdit={() => { setConfirmDelete(false); startEdit(policy); }}
                />
              ))}
            </div>
          </section>
        </>
      )}

      {/* Add/Edit Form Modal */}
      {adding && (
        <AddPolicyDialog
          targetUserId={viewUserId}
          ownerOptions={members.map((m) => ({ id: m.id, name: m.name }))}
          onClose={() => setAdding(false)}
        />
      )}
      {showForm && editing && (
        <ModalScope onClose={closeForm}>
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="policy-form-title" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
              <h2 id="policy-form-title" className="text-xl font-semibold mb-4">Edit Policy</h2>
              <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="policy-type" required>Policy Type</Label>
                    <select id="policy-type" {...register('policyType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      {Object.entries(POLICY_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label required>Provider Name</Label>
                    <Input {...register('providerName')} placeholder="LIC, HDFC Life…" />
                    {errors.providerName && <p className="text-xs text-destructive">{errors.providerName.message}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="policy-number" required>Policy Number</Label>
                    <Input id="policy-number" {...register('policyNumber')} />
                    {errors.policyNumber && <p className="text-xs text-destructive">{errors.policyNumber.message}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="policy-name" required>Policy Name</Label>
                    <Input id="policy-name" {...register('policyName')} placeholder="e.g., Jeevan Anand" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="policy-sum-assured" required>Sum Assured (₹)</Label>
                    <Input id="policy-sum-assured" {...register('sumAssured')} type="number" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="policy-premium-amount" required>Premium Amount (₹)</Label>
                    <Input id="policy-premium-amount" {...register('premiumAmount')} type="number" />
                  </div>
                  <div className="space-y-1">
                    <Label required>Frequency</Label>
                    <select {...register('premiumFrequency')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      {Object.entries(FREQ_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="policy-premium-due-date">Premium Due Day (1-31, optional)</Label>
                    <Input id="policy-premium-due-date" {...register('premiumDueDate')} type="number" min="1" max="31" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="policy-start-date" required>Start Date</Label>
                    <Input id="policy-start-date" {...register('startDate')} type="date" />
                  </div>
                  <div className="space-y-1">
                    <Label>End/Maturity Date (optional)</Label>
                    <Input {...register('endDate')} type="date" />
                  </div>
                  <div className="space-y-1">
                    <Label>Nominee</Label>
                    <p className="flex min-h-9 items-center text-sm text-muted-foreground">
                      {editing?.nomination ? `${nominationText(editing.nomination)} · ` : 'Recorded on '}
                      <Link to="/settings?tab=nominees" className="ml-1 font-semibold text-primary-text hover:underline">
                        {editing?.nomination ? 'edit on Nominees' : 'Nominees'}
                      </Link>
                    </p>
                  </div>
                  <div className="space-y-1">
                    <Label>Agent Contact (optional)</Label>
                    <Input {...register('agentContact')} placeholder="+91 98765 43210" />
                  </div>
                </div>
                {watchedPolicyType === 'VEHICLE' && (
                  <div className="space-y-1">
                    <Label>Covers (optional)</Label>
                    {isAssetsError ? (
                      <p className="text-xs text-destructive">
                        Couldn't load vehicles — an existing link won't show here, but is unaffected.
                      </p>
                    ) : candidateVehicles.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No vehicle assets yet — add one on the Assets page first.
                      </p>
                    ) : (
                      <div className="max-h-40 overflow-y-auto rounded-md border p-2 space-y-1">
                        {candidateVehicles.map((v) => (
                          <label key={v.id} className="flex items-center gap-2 cursor-pointer text-sm">
                            <input
                              type="checkbox"
                              checked={selectedVehicleIds.includes(v.id)}
                              onChange={() => toggleVehicle(v.id)}
                              className="rounded"
                            />
                            <span>
                              {v.name}
                              {v.registrationNumber && ` (${v.registrationNumber})`}
                              {v.insurancePolicyId && v.insurancePolicyId !== editing?.id && (
                                <span className="text-xs text-muted-foreground">
                                  {' '}— currently linked to {v.insurancePolicy?.providerName ?? 'another policy'}
                                  {v.insurancePolicy?.policyName ? ` · ${v.insurancePolicy.policyName}` : ''}
                                </span>
                              )}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...register('is80cEligible')} className="rounded" />
                    <span className="text-sm">80C Eligible (LIC premiums etc.)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...register('is80dEligible')} className="rounded" />
                    <span className="text-sm">80D Eligible (Health insurance)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" {...register('isForParents')} className="rounded" />
                    <span className="text-sm">For Parents (80D parents sub-limit ₹25K)</span>
                  </label>
                </div>
                <div className="space-y-1">
                  <Label>Notes (optional)</Label>
                  <Input {...register('notes')} placeholder="Optional notes" />
                </div>
                <div className="flex flex-wrap justify-end gap-3 pt-2">
                  {/* Delete lives here, behind a second click, rather than as a bare icon on
                      every card where one stray tap removed a policy. */}
                  {editing && (
                    <Button
                      type="button"
                      variant="outline"
                      className="mr-auto text-destructive"
                      disabled={isSaving || deleteMutation.isPending}
                      onClick={() => {
                        if (!confirmDelete) { setConfirmDelete(true); return; }
                        deleteMutation.mutate(editing.id, { onSuccess: closeForm });
                      }}
                    >
                      {confirmDelete ? 'Yes, delete this policy' : 'Delete policy'}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    // Disabled while saving: the modal is the only way to reach a
                    // different Edit/Add session (the backdrop below it blocks clicks),
                    // so this is what stops a still-in-flight submission's own
                    // end-of-flow (setShowForm(false) etc.) from later closing/resetting
                    // a DIFFERENT form the user opened in the meantime.
                    disabled={isSaving}
                    onClick={closeForm}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={isSaving}>
                    Update Policy
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </ModalScope>
      )}
    </div>
  );
}
