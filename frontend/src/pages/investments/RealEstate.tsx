import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { noteUnlinkedPayments } from '@/lib/holderLinks';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Pencil, Check, X, Trash2, Users, Building2, TrendingUp, Tag } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, SmallButton } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Pill } from '@/components/shared/Pill';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { investmentsApi, type RealEstateProperty } from '@/api/investments';
import { useToast } from '@/contexts/ToastContext';
import { formatDate } from '@/lib/dateFormat';
import { CHIP_COLOR_FALLBACK, PROPERTY_TYPE_COLORS } from '@/lib/chipColors';
import { buildMemberColorMap, resolveAvatarColor } from '@/lib/memberAvatar';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { useFY } from '@/contexts/FYContext';
import { taxApi } from '@/api/tax';
import type { HousePropertyDetail } from '@/types/tax';
import { cn } from '@/lib/utils';
import { Rupees, TypePill, gainTone, signedPct } from '@/components/investments/parts';
import { RecordSaleDialog, propertySaleOption } from '@/components/investments/RecordSaleDialog';
import { AddAssetDialog } from '@/components/investments/AddAssetDialog';
import { ModalScope } from '@/hooks/useModal';
import {
  HpBlock, LinkedRecords, UsePill, propertyUse, shareOf,
} from '@/components/investments/RealEstateDetail';

const PROPERTY_TYPES: Record<string, string> = {
  RESIDENTIAL: 'Residential', COMMERCIAL: 'Commercial', LAND: 'Land', PLOT: 'Plot',
};

const ownerSchema = z.object({
  userId: z.string().min(1, 'Owner required'),
  sharePercent: z.coerce.number<number>().positive('Share must be greater than 0').max(100, 'Share cannot exceed 100'),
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

// `''` (a blank input) means "clear this field" — preprocessed to `null` so the wire
// payload can tell it apart from `undefined`. The form sends the full object on every
// save, so `null` is the only way to signal an intentional clear (see accounts.ts's
// backend `.nullable()` precedent). Without this, `''` coerced straight to `0` for
// rentalIncomeMonthly and persisted `''` instead of clearing notes.
const propertySchema = z.object({
  propertyType: z.string(),
  propertyName: z.string().min(1, 'Required'),
  location: z.string().min(1, 'Required'),
  purchasePrice: z.coerce.number<number>().positive(),
  currentValue: z.coerce.number<number>().positive(),
  purchaseDate: z.string(),
  rentalIncomeMonthly: z.preprocess(
    (value) => (value === '' ? null : value),
    z.coerce.number<number>().nullable().optional(),
  ),
  notes: z.preprocess((value) => (value === '' ? null : value), z.string().nullable().optional()),
  owners: ownersSchema,
});

const ownersEditorSchema = z.object({ owners: ownersSchema });

type PropertyForm = z.infer<typeof propertySchema>;
type PropertyFormInput = z.input<typeof propertySchema>;
type OwnersForm = z.infer<typeof ownersEditorSchema>;

// No standalone route renders this without a parent any more (App.tsx redirects
// /real-estate -> /assets?tab=real-estate). AssetsPage passes viewUserId from the
// sidebar's Showing switch (useMemberSelector), and its tab bar as `tabs`, which this
// page places under its own header: the header's actions (Record a sale, Add property)
// belong to this page's dialogs.
export default function RealEstatePage({ viewUserId, tabs }: { viewUserId?: string; tabs?: ReactNode }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  // The edit form; adding goes through AddAssetDialog.
  const [showPropertyForm, setShowPropertyForm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingProperty, setEditingProperty] = useState<RealEstateProperty | null>(null);
  const [editingREId, setEditingREId] = useState<string | null>(null);
  const [editREValue, setEditREValue] = useState('');
  const [editingOwnersProperty, setEditingOwnersProperty] = useState<RealEstateProperty | null>(null);
  // null: closed; an id: that property's Sell.
  const [saleFor, setSaleFor] = useState<string | null>(null);
  const { selectedFY } = useFY();
  const { toast } = useToast();

  const { members } = useMemberSelector();
  const isAdmin = user?.role === 'ADMIN';
  const isViewingFamilyWide = isAdmin && !viewUserId;
  const ownerOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string }>();
    if (user) byId.set(user.id, { id: user.id, name: user.name });
    members.forEach((member) => byId.set(member.id, { id: member.id, name: member.name }));
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [members, user]);

  const getDefaultOwnerRows = () => [{ userId: viewUserId ?? user?.id ?? ownerOptions[0]?.id ?? '', sharePercent: 100 }];
  const getDefaultPropertyValues = () => ({
    propertyType: 'RESIDENTIAL',
    propertyName: '',
    location: '',
    purchasePrice: '',
    currentValue: '',
    purchaseDate: '',
    rentalIncomeMonthly: '',
    notes: '',
    owners: getDefaultOwnerRows(),
  }) as any;

  const { data: reData } = useQuery({
    queryKey: ['realestate', viewUserId],
    queryFn: () => investmentsApi.getRealEstate(viewUserId ? { targetUserId: viewUserId } : undefined),
  });

  const propertyForm = useForm<PropertyFormInput, unknown, PropertyForm>({ resolver: zodResolver(propertySchema), defaultValues: getDefaultPropertyValues() });
  const propertyOwnerFields = useFieldArray({ control: propertyForm.control, name: 'owners' });
  const ownersForm = useForm<OwnersForm>({ resolver: zodResolver(ownersEditorSchema), defaultValues: { owners: getDefaultOwnerRows() } });
  const editOwnerFields = useFieldArray({ control: ownersForm.control, name: 'owners' });
  const propertyOwners = propertyForm.watch('owners') ?? [];
  const editOwners = ownersForm.watch('owners') ?? [];
  const propertyOwnerTotal = propertyOwners.reduce((sum, owner) => sum + Number(owner.sharePercent || 0), 0);
  const editOwnerTotal = editOwners.reduce((sum, owner) => sum + Number(owner.sharePercent || 0), 0);

  const invalidateRE = () => qc.invalidateQueries({ queryKey: ['realestate'] });

  const updateREValueMutation = useMutation({
    mutationFn: ({ id, value }: { id: string; value: number }) =>
      investmentsApi.updateRealEstate(id, { currentValue: value }),
    onSuccess: () => { invalidateRE(); setEditingREId(null); },
  });

  const sellMutation = useMutation({
    mutationFn: ({ id, salePrice, date }: { id: string; salePrice: number; date: string }) =>
      investmentsApi.sellRealEstate(id, { salePrice, date }),
    onSuccess: () => {
      // Net worth reads currentValue live, so the sold property must stop counting —
      // invalidating just ['realestate'] would leave a stale dashboard figure.
      invalidateRE();
      qc.invalidateQueries({ queryKey: ['report-networth'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['net-worth-history'] });
      // recordRealEstateSale mirrors soldAt onto the linked Asset too, so the Loans
      // collateral picker and the Assets page must stop showing it as available.
      qc.invalidateQueries({ queryKey: ['assets'] });
      setSaleFor(null);
      toast({ title: 'Sale recorded', variant: 'success' });
    },
    onError: (err: any) => {
      // The loan-collateral guard surfaces here as a 409 with a specific reason —
      // without this the click would just silently do nothing.
      toast({ title: err?.response?.data?.message ?? 'Failed to record sale', variant: 'error' });
    },
  });

  const updatePropertyMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: PropertyForm }) => investmentsApi.updateRealEstate(id, data),
    onSuccess: (saved) => {
      invalidateRE(); setShowPropertyForm(false); setEditingProperty(null); propertyForm.reset(getDefaultPropertyValues());
      const unlinked = noteUnlinkedPayments(qc, saved?.unlinkedPayments, saved?.unlinkedRecurringRules);
      if (unlinked) toast({ title: 'Property updated', description: unlinked, variant: 'success' });
    },
  });

  const updateOwnersMutation = useMutation({
    mutationFn: ({ id, owners }: { id: string; owners: OwnersForm['owners'] }) =>
      investmentsApi.updateRealEstate(id, { owners }),
    onSuccess: (saved) => {
      invalidateRE(); setEditingOwnersProperty(null);
      const unlinked = noteUnlinkedPayments(qc, saved?.unlinkedPayments, saved?.unlinkedRecurringRules);
      if (unlinked) toast({ title: 'Owners updated', description: unlinked, variant: 'success' });
    },
  });

  const properties: RealEstateProperty[] = reData?.properties ?? [];

  const getNextOwnerId = (owners: { userId: string }[]) =>
    ownerOptions.find((option) => !owners.some((owner) => owner.userId === option.id))?.id ?? '';

  const openAddPropertyForm = () => setAdding(true);

  const openEditPropertyForm = (property: RealEstateProperty) => {
    setEditingProperty(property);
    setEditingREId(null);
    propertyForm.reset({
      propertyType: property.propertyType,
      propertyName: property.propertyName,
      location: property.location,
      purchasePrice: property.purchasePrice,
      currentValue: property.currentValue,
      purchaseDate: property.purchaseDate?.slice(0, 10),
      rentalIncomeMonthly: property.rentalIncomeMonthly ?? '',
      notes: property.notes ?? '',
      owners: property.owners?.length
        ? property.owners.map((owner) => ({ userId: owner.userId, sharePercent: Number(owner.sharePercent) }))
        : [{ userId: property.userId || ownerOptions[0]?.id || user?.id || '', sharePercent: 100 }],
    } as any);
    setShowPropertyForm(true);
  };

  const closePropertyForm = () => {
    setShowPropertyForm(false);
    setEditingProperty(null);
    propertyForm.reset(getDefaultPropertyValues());
  };

  const openOwnersEditor = (property: RealEstateProperty) => {
    setEditingOwnersProperty(property);
    ownersForm.reset({
      owners: property.owners?.length
        ? property.owners.map((owner) => ({ userId: owner.userId, sharePercent: Number(owner.sharePercent) }))
        : [{ userId: property.userId || ownerOptions[0]?.id || user?.id || '', sharePercent: 100 }],
    });
  };

  // Schedule HP entries for the FY say how each property is used and carry the rental
  // working; same cache key as Tax Centre's House Property tab.
  const { data: hpEntries = [] } = useQuery({
    queryKey: ['hp-entries', selectedFY, viewUserId],
    queryFn: () => taxApi.listHouseProperty(selectedFY, viewUserId),
  });
  const hpByProperty = new Map<string, HousePropertyDetail>();
  hpEntries.forEach((hp) => { if (hp.realEstateId) hpByProperty.set(hp.realEstateId, hp); });

  const owned = properties.filter((p) => !p.soldAt);
  // Totals count what the viewer owns: a member's share of a co-owned property, the
  // whole of it family-wide. Sold properties have left the totals.
  const totals = owned.reduce((t, p) => {
    const s = shareOf(p);
    return { paid: t.paid + s.paid, value: t.value + s.value, rentMonthly: t.rentMonthly + s.rentMonthly };
  }, { paid: 0, value: 0, rentMonthly: 0 });
  const saleOptions = owned.map((p) => propertySaleOption(p, p.id));

  const plural = (n: number) => `${n} propert${n === 1 ? 'y' : 'ies'}`;
  const iconTone = (type: string) => PROPERTY_TYPE_COLORS[type] ?? CHIP_COLOR_FALLBACK;

  function saveValue(id: string) {
    const v = Number(editREValue);
    if (v > 0) updateREValueMutation.mutate({ id, value: v });
  }

  /** Growth a year, compounded, from purchase to today; nothing under a year held. */
  function cagr(p: RealEstateProperty): number | null {
    const years = (Date.now() - new Date(p.purchaseDate).getTime()) / (365.25 * 864e5);
    const { paid, value } = shareOf(p);
    if (years < 1 || paid <= 0 || value <= 0) return null;
    return (Math.pow(value / paid, 1 / years) - 1) * 100;
  }

  const colorById = buildMemberColorMap(members);

  function shareBar(p: RealEstateProperty) {
    const owners = p.owners?.length
      ? p.owners.map((o) => ({ id: o.userId, name: o.name || o.email || 'Owner', share: Number(o.sharePercent) }))
      : p.userName ? [{ id: p.userId ?? '', name: p.userName, share: 100 }] : [];
    if (owners.length === 0) return <p className="text-[13px] text-muted-foreground">No owner recorded</p>;
    // The member's own colour tag, else their place in the family list, as avatars pick it.
    const color = (id: string) => resolveAvatarColor(members.find((m) => m.id === id)?.colorTag, colorById.get(id));
    return (
      <div>
        <div aria-hidden="true" className="flex h-2 gap-[2px] overflow-hidden rounded-full">
          {owners.map((o) => <div key={o.id} className="h-2" style={{ width: `${o.share}%`, backgroundColor: color(o.id) }} />)}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 text-[12.5px] text-muted-foreground">
          {owners.map((o) => (
            <span key={o.id} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: color(o.id) }} />
              {o.name} {o.share}%
            </span>
          ))}
        </div>
        {p.sharePercent != null && p.sharePercent < 100 && (
          <p className="mt-1 text-[12px] text-muted-foreground">This view counts {p.sharePercent}%</p>
        )}
      </div>
    );
  }

  function renderProperty(p: RealEstateProperty) {
    const s = shareOf(p);
    const hp = hpByProperty.get(p.id);
    const use = propertyUse(p, hp);
    const sold = !!p.soldAt;
    const growth = s.value - s.paid;
    const rate = cagr(p);
    const letOut = !sold && (s.rentMonthly > 0 || hp?.usage === 'LET_OUT' || hp?.usage === 'DEEMED_LET_OUT');
    return (
      <Card key={p.id} role="article" aria-label={p.propertyName} className={cn('p-5 sm:p-6', sold && 'opacity-80')}>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-[20px] font-semibold tracking-[-0.01em]">{p.propertyName}</h3>
              {use && <UsePill use={use} />}
              <TypePill className={iconTone(p.propertyType)}>{PROPERTY_TYPES[p.propertyType] ?? p.propertyType}</TypePill>
              {sold && <Pill tone="slate">Sold {formatDate(p.soldAt)}</Pill>}
            </div>
            <p className="text-[13px] text-muted-foreground">
              {[p.location, `bought ${formatDate(p.purchaseDate)}`].filter(Boolean).join(', ')}
              {isViewingFamilyWide && p.userName ? `, ${p.userName}` : ''}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div>
                <p className="text-[12.5px] text-muted-foreground">{sold ? 'Sold for' : 'Today'}</p>
                {editingREId === p.id ? (
                  <div className="mt-1 flex items-center gap-1">
                    <Input
                      type="number"
                      step="1000"
                      aria-label={`New value for ${p.propertyName}`}
                      value={editREValue}
                      onChange={(e) => setEditREValue(e.target.value)}
                      className="h-8 w-28 text-xs"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveValue(p.id);
                        if (e.key === 'Escape') setEditingREId(null);
                      }}
                    />
                    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Save value" onClick={() => saveValue(p.id)}>
                      <Check className="h-3.5 w-3.5 text-success-ink" aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Cancel" onClick={() => setEditingREId(null)}>
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <p className="font-display text-[19px] font-semibold"><Rupees amount={sold ? p.salePrice ?? 0 : s.value} /></p>
                )}
              </div>
              <div>
                <p className="text-[12.5px] text-muted-foreground">Bought for</p>
                <p className="font-display text-[19px] font-semibold"><Rupees amount={s.paid} /></p>
              </div>
              <div>
                <p className="text-[12.5px] text-muted-foreground">Growth</p>
                <p className="font-display text-[19px] font-semibold"><Rupees amount={sold ? (p.salePrice ?? 0) - s.paid : growth} signed className={gainTone(growth)} /></p>
                {!sold && <p className="text-[12px] text-muted-foreground">{rate != null ? `${rate.toFixed(1)}% a year` : s.paid > 0 ? `${signedPct((growth / s.paid) * 100, 0)} so far` : ''}</p>}
              </div>
            </div>
            <div className="mt-5">
              <p className="mb-2 text-[13px] font-semibold">Owners</p>
              {shareBar(p)}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {!sold && (
                <SmallButton onClick={() => { setEditingREId(p.id); setEditREValue(String(p.currentValue)); }} aria-label={`Update value of ${p.propertyName}`}>
                  <TrendingUp className="h-4 w-4" aria-hidden="true" /> Update value
                </SmallButton>
              )}
              <SmallButton onClick={() => openEditPropertyForm(p)} aria-label={`Edit ${p.propertyName}`}>
                <Pencil className="h-4 w-4" aria-hidden="true" /> Edit
              </SmallButton>
              <SmallButton onClick={() => openOwnersEditor(p)} aria-label={`Edit owners of ${p.propertyName}`}>
                <Users className="h-4 w-4" aria-hidden="true" /> Owners
              </SmallButton>
              {!sold && (
                <SmallButton onClick={() => setSaleFor(p.id)} aria-label={`Sell ${p.propertyName}`}>
                  <Tag className="h-4 w-4" aria-hidden="true" /> Sell
                </SmallButton>
              )}
            </div>
          </div>
          <div className="space-y-5">
            {letOut ? <HpBlock property={p} hp={hp} /> : p.loan && !sold ? (
              <p className="rounded-2xl bg-muted p-4 text-[13.5px]">
                Linked to the <Link to="/loans" className="font-semibold text-primary-text hover:underline">{p.loan.lenderName} loan</Link>,{' '}
                <Rupees amount={p.loan.outstandingBalance} className="font-semibold" /> outstanding. Equity in this home:{' '}
                <Rupees amount={p.currentValue - p.loan.outstandingBalance} className="font-semibold" />.
              </p>
            ) : (
              <p className="rounded-2xl bg-muted p-4 text-[13.5px] text-muted-foreground">
                {sold ? 'Sold, so it no longer counts toward net worth.' : 'Not let out and no loan against it.'} Only the current value is stored.
                Update it after a new valuation or market change.
              </p>
            )}
            <LinkedRecords property={p} hp={hp} />
          </div>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={<>Real estate, {plural(owned.length)} worth <Rupees amount={totals.value} />{totals.rentMonthly > 0 && <>, <Rupees amount={totals.rentMonthly} /> rent a month</>}</>}
        title="Assets"
        action={!isViewingFamilyWide && <HeaderAction label="Add property" onClick={openAddPropertyForm} />}
      >
        {tabs}
      </PageHeader>

      {properties.length === 0 ? (
        <EmptyState
          card
          icon={Building2}
          title="No properties added yet"
          description="Add residential, commercial, or land properties with purchase cost and current value."
          actionLabel={!isViewingFamilyWide ? 'Add property' : undefined}
          onAction={!isViewingFamilyWide ? openAddPropertyForm : undefined}
        />
      ) : (
        <div className="space-y-5">{properties.map(renderProperty)}</div>
      )}

      {saleFor && (
        <RecordSaleDialog
          options={saleOptions.filter((o) => o.key === saleFor)}
          initialKey={saleFor}
          isPending={sellMutation.isPending}
          onConfirm={(id, salePrice, date) => sellMutation.mutate({ id, salePrice, date })}
          onClose={() => setSaleFor(null)}
        />
      )}

      {adding && (
        <AddAssetDialog
          initialKind="REAL_ESTATE"
          targetUserId={viewUserId}
          ownerOptions={ownerOptions}
          onClose={() => setAdding(false)}
        />
      )}

      {showPropertyForm && editingProperty && (
        <ModalScope onClose={closePropertyForm}>
          <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
            <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
              <h2 className="text-xl font-semibold mb-4">Edit Property</h2>
              <form
                onSubmit={propertyForm.handleSubmit((data) => {
                  updatePropertyMutation.mutate({ id: editingProperty.id, data });
                })}
                className="space-y-4"
              >
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label required>Type</Label>
                    <select {...propertyForm.register('propertyType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      {Object.entries(PROPERTY_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1"><Label required>Property Name</Label><Input {...propertyForm.register('propertyName')} placeholder="e.g. Flat 4B, Andheri West" /></div>
                  <div className="space-y-1 col-span-2"><Label required>Location</Label><Input {...propertyForm.register('location')} placeholder="City, State" /></div>
                  <div className="space-y-1"><Label required>Purchase Price (₹)</Label><Input {...propertyForm.register('purchasePrice')} type="number" /></div>
                  <div className="space-y-1"><Label required>Current Value (₹)</Label><Input {...propertyForm.register('currentValue')} type="number" /></div>
                  <div className="space-y-1"><Label required>Purchase Date</Label><Input {...propertyForm.register('purchaseDate')} type="date" /></div>
                  <div className="space-y-1"><Label>Monthly Rental (₹)</Label><Input {...propertyForm.register('rentalIncomeMonthly')} type="number" placeholder="0 if not rented" /></div>
                  <div className="space-y-1 col-span-2"><Label>Notes (optional)</Label><Input {...propertyForm.register('notes')} placeholder="Optional" /></div>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label required>Owners</Label>
                    <span className={`text-xs ${Math.abs(propertyOwnerTotal - 100) <= 0.01 ? 'text-muted-foreground' : 'text-destructive'}`}>
                      Total {propertyOwnerTotal || 0}%
                    </span>
                  </div>
                  <div className="space-y-2">
                    {propertyOwnerFields.fields.map((field, index) => (
                      <div key={field.id} className="grid grid-cols-[1fr_120px_32px] gap-2 items-start">
                        <div>
                          <select {...propertyForm.register(`owners.${index}.userId`)} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                            <option value="">Select owner</option>
                            {ownerOptions.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
                          </select>
                          {propertyForm.formState.errors.owners?.[index]?.userId && (
                            <p className="text-xs text-destructive mt-1">{propertyForm.formState.errors.owners[index]?.userId?.message}</p>
                          )}
                        </div>
                        <div>
                          <Input {...propertyForm.register(`owners.${index}.sharePercent`)} type="number" min="0" max="100" step="0.01" placeholder="%" />
                          {propertyForm.formState.errors.owners?.[index]?.sharePercent && (
                            <p className="text-xs text-destructive mt-1">{propertyForm.formState.errors.owners[index]?.sharePercent?.message}</p>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={propertyOwnerFields.fields.length === 1}
                          onClick={() => propertyOwnerFields.remove(index)}
                          title="Remove owner"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  {propertyForm.formState.errors.owners?.message && (
                    <p className="text-xs text-destructive">{propertyForm.formState.errors.owners.message}</p>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => propertyOwnerFields.append({ userId: getNextOwnerId(propertyOwners), sharePercent: 0 })}
                  >
                    <Plus className="h-4 w-4 mr-1" /> Add Owner
                  </Button>
                </div>
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={closePropertyForm}>Cancel</Button>
                  <Button type="submit" disabled={updatePropertyMutation.isPending}>
                    {updatePropertyMutation.isPending ? 'Saving…' : 'Save Property'}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </ModalScope>
      )}

      {editingOwnersProperty && (
        <ModalScope onClose={() => setEditingOwnersProperty(null)}>
          <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
            <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-xl max-h-[90vh] overflow-y-auto p-6">
              <h2 className="text-xl font-semibold mb-1">Edit Owners</h2>
              <p className="text-sm text-muted-foreground mb-4">{editingOwnersProperty.propertyName}</p>
              <form
                onSubmit={ownersForm.handleSubmit((data) => updateOwnersMutation.mutate({ id: editingOwnersProperty.id, owners: data.owners }))}
                className="space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label required>Ownership Share</Label>
                    <span className={`text-xs ${Math.abs(editOwnerTotal - 100) <= 0.01 ? 'text-muted-foreground' : 'text-destructive'}`}>
                      Total {editOwnerTotal || 0}%
                    </span>
                  </div>
                  {editOwnerFields.fields.map((field, index) => (
                    <div key={field.id} className="grid grid-cols-[1fr_120px_32px] gap-2 items-start">
                      <div>
                        <select {...ownersForm.register(`owners.${index}.userId`)} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                          <option value="">Select owner</option>
                          {ownerOptions.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
                        </select>
                        {ownersForm.formState.errors.owners?.[index]?.userId && (
                          <p className="text-xs text-destructive mt-1">{ownersForm.formState.errors.owners[index]?.userId?.message}</p>
                        )}
                      </div>
                      <div>
                        <Input {...ownersForm.register(`owners.${index}.sharePercent`)} type="number" min="0" max="100" step="0.01" placeholder="%" />
                        {ownersForm.formState.errors.owners?.[index]?.sharePercent && (
                          <p className="text-xs text-destructive mt-1">{ownersForm.formState.errors.owners[index]?.sharePercent?.message}</p>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={editOwnerFields.fields.length === 1}
                        onClick={() => editOwnerFields.remove(index)}
                        title="Remove owner"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                  {ownersForm.formState.errors.owners?.message && (
                    <p className="text-xs text-destructive">{ownersForm.formState.errors.owners.message}</p>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => editOwnerFields.append({ userId: getNextOwnerId(editOwners), sharePercent: 0 })}
                  >
                    <Plus className="h-4 w-4 mr-1" /> Add Owner
                  </Button>
                </div>
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={() => setEditingOwnersProperty(null)}>Cancel</Button>
                  <Button type="submit" disabled={updateOwnersMutation.isPending}>Save Owners</Button>
                </div>
              </form>
            </div>
          </div>
        </ModalScope>
      )}
    </div>
  );
}
