import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Shield } from 'lucide-react';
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
import { StatTile } from '@/components/shared/StatTile';
import { Pill } from '@/components/shared/Pill';
import { KV, SectionHead } from '@/components/shared/SectionHead';
import { Card } from '@/components/ui/card';
import { SmallButton } from '@/components/ui/button';
import type { Tone } from '@/lib/chipColors';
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

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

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

/** Who provides the cover, "Star Health, LIC"; the policy names are on the cards below. */
function providers(policies: InsurancePolicy[]): string {
  return [...new Set(policies.map((p) => p.providerName).filter(Boolean))].join(', ');
}

/** The card's type pill: health cyan, vehicle slate, life violet, as the design does. */
const GROUP_TONE: Record<CoverGroup, Tone> = {
  life: 'violet', health: 'cyan', vehicle: 'slate', home: 'amber', other: 'brand',
};

/** A cover tile's note: whose cover it is when several people hold policies, else who provides it. */
function coverNote(policies: InsurancePolicy[], ownerOf: (p: InsurancePolicy) => Owner, manyOwners: boolean, fallback: string): string {
  if (policies.length === 0) return 'No policy yet';
  return (manyOwners ? coverSplit(policies, ownerOf) : providers(policies)) || fallback;
}

/** Who the policy covers: the vehicles it insures, its policyholder, or "Parents". */
function CoversValue({ policy, owner }: { policy: InsurancePolicy; owner: Owner }) {
  const assets = policy.assets ?? [];
  if (assets.length > 0) {
    return (
      <span className="inline-flex flex-wrap items-center justify-end gap-1">
        {assets.map((a, i) => (
          <span key={a.id} className="inline-flex items-center gap-1">
            {a.name}
            {a.registrationNumber && <span className="text-muted-foreground">({a.registrationNumber})</span>}
            {a.soldAt && <Pill tone="slate">Sold {formatDate(a.soldAt)}</Pill>}
            {i < assets.length - 1 && ','}
          </span>
        ))}
      </span>
    );
  }
  // Only the policyholder is stored, not who is insured; a parents' policy is theirs.
  if (policy.isForParents) return <>Parents</>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <MemberAvatar name={owner.name} color={owner.color} className="h-5 w-5 text-[10px]" />
      {firstName(owner.name) || owner.name}
    </span>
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
  const paidNote = policy.isPaid && policy.lastPaidDate
    ? `Paid via a linked transaction on ${formatDate(policy.lastPaidDate)}${policy.lastPaidAmount != null ? ` for ${formatINR(policy.lastPaidAmount)}` : ''}`
    : undefined;
  return (
    <Card role="article" aria-label={policy.policyName} className="flex min-w-0 flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <span aria-hidden="true" className={cn('flex h-10 w-10 flex-none items-center justify-center rounded-xl', look.soft)}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="flex flex-wrap justify-end gap-1.5">
          <Pill tone={GROUP_TONE[group]}>{POLICY_TYPE_LABELS[policy.policyType] ?? policy.policyType}</Pill>
          {chips.map((c) => <Pill key={c} tone={c === '80D' ? 'cyan' : 'violet'}>{c}</Pill>)}
        </div>
      </div>
      {/* The name opens the policy: editing, and deleting from inside the dialog. */}
      <button type="button" onClick={onEdit} className="mt-3 text-left font-semibold leading-snug hover:underline focus-visible:underline">
        {policy.policyName}
      </button>
      <p className="text-[12.5px] text-muted-foreground">{policy.providerName}, {policy.policyNumber}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <p className="text-[12.5px] text-muted-foreground">{group === 'vehicle' ? 'IDV' : 'Cover'}</p>
          <p className="font-display text-[19px] font-semibold tabular-nums">{coverAmount(policy.sumAssured)}</p>
        </div>
        <div>
          <p className="text-[12.5px] text-muted-foreground">Premium</p>
          <p className="font-display text-[19px] font-semibold tabular-nums">
            {yearly === null ? rupees(policy.premiumAmount) : rupees(yearly)}
          </p>
          <p className="text-[12px] text-muted-foreground">{yearly === null ? 'Single premium' : 'A year'}</p>
        </div>
      </div>
      <dl className="mt-3 border-t border-border pt-1">
        <KV k="Covers"><CoversValue policy={policy} owner={owner} /></KV>
        <KV k="Premium status">
          <span title={paidNote} className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold', statusLook.pill)}>
            {statusLook.dot && <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', statusLook.dot)} />}
            {status.label}
          </span>
        </KV>
        {policy.nomination && (
          <KV k="Nominee">
            {nominationText(policy.nomination)}
            {' · '}<Link to="/settings?tab=nominees" aria-label="Edit on Nominees" className="font-semibold text-primary-text hover:underline">Edit</Link>
          </KV>
        )}
        {policy.endDate && <KV k="Term">Till {monthYear(new Date(policy.endDate))}</KV>}
        {policy.agentContact && <KV k="Agent">{policy.agentContact}</KV>}
      </dl>
      {chips.length === 0 && <p className="mt-2 text-[12.5px] text-muted-foreground">No tax benefit</p>}
    </Card>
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
              title: `Could not unlink ${failed} of ${toUnlink.length} vehicle(s); policy not saved`,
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

  const sumOf = (group: CoverGroup) => inForce.filter((p) => coverGroup(p.policyType) === group);
  const total = (ps: InsurancePolicy[]) => ps.reduce((s, p) => s + p.sumAssured, 0);
  const life = sumOf('life');
  const health = sumOf('health');
  const vehicles = sumOf('vehicle');
  const canAdd = !isViewingFamilyWide;

  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={`${policies.length} ${policies.length === 1 ? 'policy' : 'policies'}, ${rupees(yearly)} in premiums a year`}
        title="Insurance"
      />

      {isLoading ? (
        <div className="py-12 text-center text-muted-foreground">Loading policies…</div>
      ) : policies.length === 0 ? (
        <EmptyState
          card
          icon={Shield}
          title="No insurance policies added yet"
          description="Add your first policy to track premiums and cover."
          actionLabel={canAdd ? 'Add policy' : undefined}
          onAction={canAdd ? openAdd : undefined}
        />
      ) : (
        <>
          <section aria-label="Cover summary" className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4 lg:gap-0">
            <StatTile label="Life cover" value={life.length ? coverAmount(total(life)) : '—'} note={coverNote(life, ownerOf, manyOwners, 'Term plans and endowment')} />
            <StatTile label="Health cover" value={health.length ? coverAmount(total(health)) : '—'} note={coverNote(health, ownerOf, manyOwners, 'Floater, senior and group')} />
            <StatTile
              label="Vehicles insured"
              value={vehicles.length ? coverAmount(total(vehicles)) : '—'}
              note={vehicles.length ? 'Insured declared value' : 'No policy yet'}
            />
            <StatTile label="Premiums a year" value={rupees(yearly)} note={`Across ${inForce.length} ${inForce.length === 1 ? 'policy' : 'policies'} in force`} />
          </section>

          {/* The premium calendar is per FY, and this is the only way to look at another year's. */}
          <PremiumCalendar policies={policies} fy={selectedFY} now={now} labelOf={calendarLabel} action={<FYSelect />} />

          <section aria-labelledby="policies-heading">
            <SectionHead
              id="policies-heading"
              title="Policies"
              sub={`${policies.length} ${policies.length === 1 ? 'policy' : 'policies'}`}
              action={canAdd && <SmallButton tone="brand" onClick={openAdd}>Add policy</SmallButton>}
            />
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
          <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
            <div role="dialog" aria-modal="true" aria-labelledby="policy-form-title" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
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
                        Could not load vehicles. Any existing link is unaffected.
                      </p>
                    ) : candidateVehicles.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No vehicle assets yet. Add one on the Assets page first.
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
                                  {' '}(currently linked to {v.insurancePolicy?.providerName ?? 'another policy'}
                                  {v.insurancePolicy?.policyName ? ` · ${v.insurancePolicy.policyName}` : ''})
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
