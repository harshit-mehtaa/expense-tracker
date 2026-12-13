import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Pencil, Check, X, Trash2, Users, Building2, TrendingUp, Tag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { investmentsApi, type RealEstateProperty } from '@/api/investments';
import { useToast } from '@/contexts/ToastContext';
import { formatDate } from '@/lib/dateFormat';
import { CHIP_COLOR_FALLBACK, PROPERTY_TYPE_COLORS } from '@/lib/chipColors';
import { StatTile } from '@/components/shared/StatTile';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { useFY } from '@/contexts/FYContext';
import { taxApi } from '@/api/tax';
import type { HousePropertyDetail } from '@/types/tax';
import { cn } from '@/lib/utils';
import { Rupees, SectionCard, TypePill, gainTone, monthYear, signedPct } from '@/components/investments/parts';
import { RecordSaleDialog, propertySaleOption } from '@/components/investments/RecordSaleDialog';
import { AddAssetDialog } from '@/components/investments/AddAssetDialog';
import { ModalScope } from '@/hooks/useModal';
import {
  LinkedRecordsCard, RentalCard, SelectedPropertyCard, propertyUse, shareOf,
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
  // null: closed; 'all': the header's picker; an id: one row's Sell.
  const [saleFor, setSaleFor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
    onSuccess: () => { invalidateRE(); setShowPropertyForm(false); setEditingProperty(null); propertyForm.reset(getDefaultPropertyValues()); },
  });

  const updateOwnersMutation = useMutation({
    mutationFn: ({ id, owners }: { id: string; owners: OwnersForm['owners'] }) =>
      investmentsApi.updateRealEstate(id, { owners }),
    onSuccess: () => { invalidateRE(); setEditingOwnersProperty(null); },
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
  const gain = totals.value - totals.paid;
  const letOutCount = owned.filter((p) => (p.rentalIncomeMonthly ?? 0) > 0).length;
  const selected = properties.find((p) => p.id === selectedId) ?? owned[0] ?? properties[0];
  // The mock's rental card follows a let-out property even when another row is selected.
  const rentalProperty = selected && (selected.rentalIncomeMonthly ?? 0) > 0 || (selected && hpByProperty.get(selected.id)?.usage === 'LET_OUT')
    ? selected
    : owned.find((p) => (p.rentalIncomeMonthly ?? 0) > 0 || hpByProperty.get(p.id)?.usage === 'LET_OUT');

  const saleOptions = owned
    .filter((p) => saleFor === 'all' || p.id === saleFor)
    .map((p) => propertySaleOption(p, p.id));

  const plural = (n: number) => `${n} propert${n === 1 ? 'y' : 'ies'}`;
  const iconTone = (type: string) => PROPERTY_TYPE_COLORS[type] ?? CHIP_COLOR_FALLBACK;

  function saveValue(id: string) {
    const v = Number(editREValue);
    if (v > 0) updateREValueMutation.mutate({ id, value: v });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<>Assets › Real estate · {plural(owned.length)}</>}
        title="Real estate"
        actions={<>
          {owned.length > 0 && (
            <Button variant="outline" className="h-11" onClick={() => setSaleFor('all')}>Record a sale</Button>
          )}
          {!isViewingFamilyWide && (
            <Button className="h-11" onClick={openAddPropertyForm}><Plus className="h-4 w-4" aria-hidden="true" /> Add property</Button>
          )}
        </>}
      >
        {tabs}
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Value today" dot="bg-info" value={<Rupees amount={totals.value} />} note={plural(owned.length)} />
        <StatTile label="You paid" value={<Rupees amount={totals.paid} />} />
        <StatTile
          label="Gain"
          dot={gain < 0 ? 'bg-danger' : 'bg-success'}
          value={<Rupees amount={gain} signed className={gainTone(gain)} />}
          note={totals.paid > 0 ? signedPct((gain / totals.paid) * 100, 0) : undefined}
        />
        {/* Rent actually received is not tracked, only the monthly rent each property is
            let for, so this says "expected", not "received". */}
        <StatTile
          label="Rent expected this FY"
          dot="bg-cyan"
          value={<Rupees amount={totals.rentMonthly * 12} />}
          note={letOutCount > 0
            ? <><Rupees amount={totals.rentMonthly} /> / month · {letOutCount} let out</>
            : 'None let out'}
        />
      </div>

      <SectionCard titleId="re-properties-title" title="Properties">
        {properties.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No properties added yet"
            description="Add a flat, house, office or plot with what you paid and what it is worth today."
            actionLabel={!isViewingFamilyWide ? 'Add property' : undefined}
            onAction={!isViewingFamilyWide ? openAddPropertyForm : undefined}
          />
        ) : (
          <div className="mt-4 md:overflow-x-auto">
            {/* One markup for both sizes: rows become stacked cards below md. */}
            <table className="w-full text-sm max-md:block md:min-w-[860px]">
              <thead className="max-md:hidden">
                <tr className="border-b border-border text-left text-xs font-semibold text-muted-foreground">
                  <th scope="col" className="py-2.5 pl-3">Property</th>
                  <th scope="col" className="py-2.5">Type</th>
                  <th scope="col" className="py-2.5">Owners</th>
                  <th scope="col" className="py-2.5 pr-4 text-right">Bought</th>
                  <th scope="col" className="py-2.5 pr-4 text-right">Value</th>
                  <th scope="col" className="py-2.5 pr-3 text-right">Income</th>
                  <th scope="col" className="py-2.5 pr-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="max-md:block">
                {properties.map((p: RealEstateProperty) => {
                  const s = shareOf(p);
                  const use = propertyUse(p, hpByProperty.get(p.id));
                  const isSelected = selected?.id === p.id;
                  const partial = p.sharePercent != null && p.sharePercent < 100;
                  return (
                    <tr
                      key={p.id}
                      className={cn(
                        'border-b border-border max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:py-4',
                        isSelected && 'bg-primary/[0.04]',
                        p.soldAt && 'text-muted-foreground',
                      )}
                    >
                      <td className="py-3.5 pl-3 max-md:col-span-2 max-md:p-0">
                        <div className="flex items-center gap-3">
                          <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', iconTone(p.propertyType))}>
                            <Building2 className="h-[18px] w-[18px]" aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <button
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => setSelectedId(p.id)}
                              className="max-w-full truncate text-left font-semibold text-foreground hover:underline"
                              title="Show details below"
                            >
                              {p.propertyName}
                            </button>
                            <p className="truncate text-xs text-muted-foreground">
                              {[p.location, use?.toLowerCase()].filter(Boolean).join(' · ')}
                              {isViewingFamilyWide && p.userName ? ` · ${p.userName}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 max-md:p-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <TypePill className={iconTone(p.propertyType)}>{PROPERTY_TYPES[p.propertyType] ?? p.propertyType}</TypePill>
                          {p.soldAt && (
                            <span className="rounded-full bg-track px-2 py-0.5 text-xs font-medium text-subtle">Sold {formatDate(p.soldAt)}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 max-md:p-0 max-md:text-right">
                        {p.owners?.length > 0
                          ? p.owners.map((o) => `${o.name || o.email || 'Owner'} ${o.sharePercent}%`).join(' · ')
                          : <span className="text-muted-foreground">—</span>}
                        {partial && <p className="text-xs text-muted-foreground">This view counts {p.sharePercent}%</p>}
                      </td>
                      <td className="py-3.5 pr-4 text-right max-md:p-0 max-md:text-left">
                        <span className="text-muted-foreground md:block">{monthYear(p.purchaseDate)} · </span>
                        <Rupees amount={s.paid} />
                      </td>
                      <td className="py-3.5 pr-4 text-right font-bold max-md:p-0">
                        {p.soldAt ? (
                          <span className="font-semibold">Sold for <Rupees amount={p.salePrice ?? 0} /></span>
                        ) : editingREId === p.id ? (
                          <div className="flex items-center justify-end gap-1">
                            <Input
                              type="number"
                              step="1000"
                              aria-label={`New value for ${p.propertyName}`}
                              value={editREValue}
                              onChange={(e) => setEditREValue(e.target.value)}
                              className="h-8 w-32 text-xs"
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
                          <Rupees amount={s.value} />
                        )}
                      </td>
                      <td className="py-3.5 pr-3 text-right max-md:p-0 max-md:text-left">
                        {!p.soldAt && s.rentMonthly > 0 ? <><Rupees amount={s.rentMonthly} /> / mo</> : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="py-3.5 pr-3 max-md:p-0">
                        <div className="flex items-center justify-end gap-0.5">
                          {!p.soldAt && (
                            <Button
                              variant="ghost" size="icon" className="h-8 w-8" aria-label="Update value" title="Update value"
                              onClick={() => { setEditingREId(p.id); setEditREValue(String(p.currentValue)); }}
                            >
                              <TrendingUp className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          )}
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Edit" title="Edit property" onClick={() => openEditPropertyForm(p)}>
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Edit owners" title="Edit owners" onClick={() => openOwnersEditor(p)}>
                            <Users className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          {!p.soldAt && (
                            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Sell" title="Record sale" onClick={() => setSaleFor(p.id)}>
                              <Tag className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="max-md:block">
                <tr className="border-t-2 border-border font-bold max-md:flex max-md:flex-wrap max-md:justify-between max-md:gap-2 max-md:pt-3">
                  <th scope="row" className="py-3.5 pl-3 text-left max-md:p-0">Total</th>
                  <td className="max-md:hidden" />
                  <td className="max-md:hidden" />
                  <td className="py-3.5 pr-4 text-right max-md:p-0"><Rupees amount={totals.paid} /></td>
                  <td className="py-3.5 pr-4 text-right max-md:p-0"><Rupees amount={totals.value} /></td>
                  <td className="py-3.5 pr-3 text-right max-md:p-0">
                    {totals.rentMonthly > 0 ? <><Rupees amount={totals.rentMonthly * 12} /> / yr</> : '—'}
                  </td>
                  <td className="max-md:hidden" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </SectionCard>

      {selected && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <SelectedPropertyCard property={selected} use={propertyUse(selected, hpByProperty.get(selected.id))} />
          <LinkedRecordsCard property={selected} hp={hpByProperty.get(selected.id)} />
        </div>
      )}

      {rentalProperty && <RentalCard property={rentalProperty} hp={hpByProperty.get(rentalProperty.id)} />}

      {saleFor && (
        <RecordSaleDialog
          options={saleOptions}
          initialKey={saleFor === 'all' ? undefined : saleFor}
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
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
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
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-xl max-h-[90vh] overflow-y-auto p-6">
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
