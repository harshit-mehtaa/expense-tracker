import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Car, Gem, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatTile } from '@/components/shared/StatTile';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTabs, tabPanelProps, usePanelId } from '@/components/shared/PageTabs';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { cn } from '@/lib/utils';
import { toDateInputValue, formatDate } from '@/lib/dateFormat';
import { assetsApi, ASSET_TYPES, VEHICLE_TYPES, FUEL_TYPES, type Asset } from '@/api/assets';
import { investmentsApi, PER_GRAM_GOLD_TYPES, type GoldHolding, type RealEstateProperty } from '@/api/investments';
import { fetchNetWorthStatement } from '@/api/dashboard';
import { ASSET_TYPE_COLORS, CHIP_COLOR_FALLBACK, FUEL_TYPE_COLORS, VEHICLE_TYPE_COLORS } from '@/lib/chipColors';
import { insuranceApi } from '@/api/insurance';
import GoldPage from '@/pages/investments/Gold';
import RealEstatePage from '@/pages/investments/RealEstate';
import { RecordSaleDialog, goldSaleOption, propertySaleOption, type SaleOption } from '@/components/investments/RecordSaleDialog';
import { AddAssetDialog, type AssetKind } from '@/components/investments/AddAssetDialog';
import { Rupees, dayMonth, firstName, gainTone, monthYear } from '@/components/investments/parts';
import { ModalScope } from '@/hooks/useModal';

/**
 * Everything the family owns outside bank and market accounts: real estate, gold,
 * vehicles and anything else, with Gold and Real estate as their own tabs.
 *
 * Deliberately keeps assets that represent a RealEstate or GoldHolding row out of the
 * vehicle and "other" lists — those already have their own tab (with the fuller
 * purchase-price/date detail this generic form doesn't collect), and showing the same
 * property twice with two different edit forms would invite the two records to
 * disagree. Same filter net worth's own asset query already applies, for the same
 * reason. The All assets overview reads the property and gold trackers directly.
 *
 * Gold and Real estate render `GoldPage`/`RealEstatePage`, which draw their own header
 * (their actions open their own dialogs) and take this page's tab bar as `tabs`. The
 * "Showing" member is owned here and passed down as `viewUserId`, so a selection
 * persists across every tab; both children still fall back to `useAuth()` for
 * `isAdmin` so they keep working standalone in their own test files. Unmounting on a
 * tab switch discards their dialog state for free — which is why this page's OWN
 * dialog state (living in the parent, so it survives a tab switch) carries the
 * defensive reset effect below instead.
 *
 * The set of tabs is closed: `realEstateId`/`goldHoldingId` on `Asset` are the only
 * `@unique` "identity" FKs to a detail tracker (schema.prisma's comment on `Asset`
 * distinguishes these from `insurancePolicyId`, a non-unique "reference" FK — Insurance
 * never participates in net worth and does not belong here). Vehicles is a view of
 * Asset rows, not a tracker of its own.
 */

const assetSchema = z.object({
  assetType: z.string(),
  name: z.string().min(1, 'Required'),
  value: z.coerce.number<number>().nonnegative(),
  notes: z.string().optional(),
  purchaseDate: z.string().optional(),
  vehicleType: z.string().optional(),
  registrationNumber: z.string().optional(),
  make: z.string().optional(),
  model: z.string().optional(),
  // Not required, unlike vehicleType — no pre-existing vehicle has a fuelType to
  // backfill from, so requiring it would break editing every vehicle added before it.
  fuelType: z.string().optional(),
  insurancePolicyId: z.string().optional(),
}).superRefine((val, ctx) => {
  if (val.assetType === 'VEHICLE' && !val.vehicleType) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['vehicleType'], message: 'Required for a vehicle' });
  }
});

type AssetForm = z.infer<typeof assetSchema>;

const EMPTY_ASSET_FORM = { assetType: 'VEHICLE', value: 0, name: '', notes: '' } as const;

// Tab ids are the frozen URL contract (`?tab=<id>`) — old links/redirects depend on
// them, so they don't change even when a label does. Labels are free to change.
const TABS = ['assets', 'gold', 'real-estate', 'vehicles'] as const;
type AssetsTab = (typeof TABS)[number];
const DEFAULT_TAB: AssetsTab = 'assets';
// `Child` is required, not optional — a future tab MUST decide it either way. Leaving
// it optional would let a new tab compile clean, render a clickable tab, and show an
// empty body, the same silent-gap class `isTab` exists to prevent for bad input. `null`
// means "rendered by this page"; every other tab's body is exactly `<Child />`.
const TAB_META: Record<AssetsTab, { label: string; Child: ComponentType<{ viewUserId?: string; tabs?: ReactNode }> | null }> = {
  assets: { label: 'All assets', Child: null },
  gold: { label: 'Gold', Child: GoldPage },
  'real-estate': { label: 'Real estate', Child: RealEstatePage },
  vehicles: { label: 'Vehicles', Child: null },
};
// Array membership, NOT an object-key lookup (`TAB_META[raw]`): a plain object's
// inherited keys ('constructor', 'toString', '__proto__', ...) are truthy lookups too,
// which would wrongly accept `?tab=constructor` as a valid tab. `TABS.includes` has no
// prototype chain to fall into.
function isTab(v: string): v is AssetsTab {
  return (TABS as readonly string[]).includes(v);
}

const GOLD_KIND_ROWS: Array<{ type: string; label: string; short: string; color: string }> = [
  { type: 'PHYSICAL', label: 'Jewellery & coins', short: 'Physical', color: 'hsl(var(--caution))' },
  { type: 'SGB', label: 'Sovereign gold bonds', short: 'SGB', color: 'hsl(var(--warning))' },
  { type: 'GOLD_ETF', label: 'Gold ETF', short: 'ETF', color: 'hsl(var(--pink))' },
  { type: 'DIGITAL', label: 'Digital gold', short: 'Digital', color: 'hsl(var(--violet))' },
];
const PROPERTY_TYPE_LABEL: Record<string, string> = { RESIDENTIAL: 'Residential', COMMERCIAL: 'Commercial', LAND: 'Land', PLOT: 'Plot' };
const LOAN_LABEL: Record<string, string> = { HOME: 'home loan', AUTO: 'car loan', GOLD: 'gold loan', LAP: 'loan against property' };

const goldValue = (h: GoldHolding) => h.quantityGrams * h.currentPricePerGram;
/** A member's view returns their share of a jointly owned property; family-wide, the whole. */
const propertyValue = (p: RealEstateProperty) => p.currentValueShare ?? p.currentValue;
const propertyPaid = (p: RealEstateProperty) => p.purchasePriceShare ?? p.purchasePrice;

/** "MH 12 ··· 4417": state and RTO, then the last four, as the mock masks a plate. */
function maskedPlate(reg?: string | null): string | null {
  if (!reg) return null;
  const plain = reg.replace(/[\s-]/g, '').toUpperCase();
  if (plain.length <= 6) return plain;
  return `${plain.slice(0, 2)} ${plain.slice(2, 4)} ··· ${plain.slice(-4)}`;
}

/** What the property is used for, from what's stored: rent on record, or land. Nothing else is claimed. */
function propertyUse(p: RealEstateProperty): { label: string; detail: string; tone: string } | null {
  if (p.rentalIncomeMonthly && p.rentalIncomeMonthly > 0) {
    return { label: 'Let out', detail: 'Let out', tone: 'bg-success/[0.12] text-success-ink' };
  }
  if (p.propertyType === 'LAND' || p.propertyType === 'PLOT') {
    return { label: 'Vacant land', detail: 'Vacant land', tone: 'bg-muted text-muted-foreground' };
  }
  return null;
}

export default function AssetsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const panelId = usePanelId();
  // The edit form; adding goes through AddAssetDialog.
  const [showForm, setShowForm] = useState(false);
  const [addKind, setAddKind] = useState<AssetKind | null>(null);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  // undefined: closed. '': opened from the header (pick what was sold). A key: from a card.
  const [saleKey, setSaleKey] = useState<string | undefined>(undefined);

  const { user } = useAuth();
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;

  // Any value not in TABS (missing, bogus, or a stale/hand-typed query param) must
  // fall back to the default tab, never render neither. Deliberately not normalized
  // back into the URL — an invalid `?tab=` stays visible in the address bar even
  // though the UI shows the default tab, which is an acceptable tradeoff against the
  // extra effect it would take to rewrite the URL out from under the user.
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab: AssetsTab = rawTab && isTab(rawTab) ? rawTab : DEFAULT_TAB;
  function setActiveTab(tab: AssetsTab) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === DEFAULT_TAB) next.delete('tab');
      else next.set('tab', tab);
      return next;
    }, { replace: true });
  }
  const onOverview = activeTab === 'assets';
  const ownsBody = activeTab === 'assets' || activeTab === 'vehicles';

  // The child tabs fetch their own data; these run only while this page draws the body.
  const { data: allAssets = [] } = useQuery({
    queryKey: ['assets', viewUserId],
    queryFn: () => assetsApi.getAll(viewUserId),
    enabled: ownsBody,
  });
  // Same keys the Gold and Real estate tabs use, so switching tabs reads the cache.
  const { data: goldData } = useQuery({
    queryKey: ['gold', viewUserId],
    queryFn: () => investmentsApi.getGold(viewUserId ? { targetUserId: viewUserId } : undefined),
    enabled: onOverview,
  });
  const { data: reData } = useQuery({
    queryKey: ['realestate', viewUserId],
    queryFn: () => investmentsApi.getRealEstate(viewUserId ? { targetUserId: viewUserId } : undefined),
    enabled: onOverview,
  });
  // For "N% of everything you own" — shared with Home's net-worth bar and Reports.
  const { data: statement } = useQuery({
    queryKey: ['report-networth', viewUserId],
    queryFn: () => fetchNetWorthStatement(isAdmin ? viewUserId : undefined),
    enabled: onOverview,
  });

  const assets = allAssets.filter((a) => !a.realEstateId && !a.goldHoldingId);

  const form = useForm<AssetForm>({ resolver: zodResolver(assetSchema), defaultValues: EMPTY_ASSET_FORM });
  const watchedAssetType = form.watch('assetType');

  // Defense-in-depth, not a currently-reachable path: tab switches go through
  // setActiveTab ({replace:true}), so browser Back can't return here mid-dialog, and
  // the full-screen dialogs currently obscure the tab bar anyway. Kept so a future
  // navigation path (or a dialog that stops being full-screen) can't leave a
  // stale/possibly-deleted asset id sitting in state, silently resubmitted later.
  useEffect(() => {
    if (!ownsBody) {
      setShowForm(false);
      setAddKind(null);
      setEditingAsset(null);
      setSaleKey(undefined);
      form.reset(EMPTY_ASSET_FORM);
    }
  }, [ownsBody, form]);

  // Who the linked policy must belong to — the asset's actual owner when editing (not
  // necessarily the requester, e.g. an ADMIN editing a member's asset), else whoever the
  // member selector is currently scoped to, else the current user. Fetched server-side
  // scoped via targetUserId (mirroring the gold-holding picker in Loans.tsx) rather than
  // an unscoped family-wide fetch filtered client-side — the latter would ship every
  // other member's sumAssured/policyNumber into the browser just to filter
  // it away, and an admin editing one member's vehicle in family-wide view would see a
  // DIFFERENT member's policies in the picker.
  const policyOwnerId = editingAsset?.userId ?? viewUserId ?? user?.id;
  // Cached under the SAME key Insurance.tsx uses for the full list ['insurance', X] —
  // deliberately fetching and caching the unfiltered list here too (VEHICLE-filtering
  // happens below, after the query, not inside queryFn) so this entry stays consistent
  // with what Insurance.tsx itself caches, rather than poisoning a shared key with a
  // narrowed list (see Loans.tsx's identical insurance query for the bug this avoids).
  const { data: allPolicies = [], isError: isPoliciesError } = useQuery({
    queryKey: ['insurance', policyOwnerId],
    queryFn: () => insuranceApi.getAll(policyOwnerId ? { targetUserId: policyOwnerId } : undefined),
    enabled: showForm && watchedAssetType === 'VEHICLE',
  });
  const vehiclePolicies = allPolicies.filter((p) => p.policyType === 'VEHICLE');
  const watchedInsurancePolicyId = form.watch('insurancePolicyId');

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['assets'] });
    qc.invalidateQueries({ queryKey: ['report-networth'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['net-worth-history'] });
    // A create/update/delete/sell here can change what a linked policy's
    // "Covers:" list shows on the Insurance page.
    qc.invalidateQueries({ queryKey: ['insurance'] });
  };

  const closeForm = () => { setShowForm(false); setEditingAsset(null); form.reset(EMPTY_ASSET_FORM); };
  const openAdd = (kind: AssetKind) => setAddKind(kind);

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: AssetForm }) => assetsApi.update(id, data),
    onSuccess: () => { invalidate(); closeForm(); },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Failed to update item', variant: 'error' }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => assetsApi.delete(id),
    onSuccess: () => invalidate(),
    // The 409 from securing an active loan is the useful case to surface — without
    // this a blocked delete just silently does nothing.
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Failed to delete item', variant: 'error' }),
  });

  // One dialog sells anything on the overview, so the key says which tracker owns it.
  const sellMutation = useMutation({
    mutationFn: ({ key, salePrice, date }: { key: string; salePrice: number; date: string }) => {
      const [kind, id] = key.split(':');
      if (kind === 're') return investmentsApi.sellRealEstate(id, { salePrice, date });
      if (kind === 'gold') return investmentsApi.sellGold(id, { salePrice, date });
      return assetsApi.sell(id, { salePrice, date });
    },
    onSuccess: (_data, { key }) => {
      invalidate();
      if (key.startsWith('re:')) qc.invalidateQueries({ queryKey: ['realestate'] });
      if (key.startsWith('gold:')) qc.invalidateQueries({ queryKey: ['gold'] });
      setSaleKey(undefined);
      toast({ title: 'Sale recorded', variant: 'success' });
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Failed to record sale', variant: 'error' }),
  });

  const openEdit = (a: Asset) => {
    setEditingAsset(a);
    form.reset({
      assetType: a.assetType,
      name: a.name,
      value: a.value,
      notes: a.notes ?? '',
      purchaseDate: a.purchaseDate ? toDateInputValue(new Date(a.purchaseDate)) : '',
      vehicleType: a.vehicleType ?? '',
      registrationNumber: a.registrationNumber ?? '',
      make: a.make ?? '',
      model: a.model ?? '',
      fuelType: a.fuelType ?? '',
      insurancePolicyId: a.insurancePolicyId ?? '',
    });
    setShowForm(true);
  };

  const ActiveChild = TAB_META[activeTab].Child;

  const vehicles = assets.filter((a) => a.assetType === 'VEHICLE');
  // Anything that isn't a vehicle: OTHER, plus a PROPERTY or GOLD asset created from the
  // Loans collateral picker without a tracker behind it.
  const otherItems = assets.filter((a) => a.assetType !== 'VEHICLE');
  const heldVehicles = vehicles.filter((a) => !a.soldAt);
  const heldOther = otherItems.filter((a) => !a.soldAt);

  const properties: RealEstateProperty[] = reData?.properties ?? [];
  const heldProperties = properties.filter((p) => !p.soldAt);
  const gold = goldData?.holdings ?? [];
  const heldGold = gold.filter((h) => !h.soldAt);

  const realEstateTotal = heldProperties.reduce((s, p) => s + propertyValue(p), 0);
  const goldTotal = heldGold.reduce((s, h) => s + goldValue(h), 0);
  const vehiclesTotal = heldVehicles.reduce((s, a) => s + a.value, 0);
  const otherTotal = heldOther.reduce((s, a) => s + a.value, 0);
  const grandTotal = realEstateTotal + goldTotal + vehiclesTotal + otherTotal;
  const shareOfAll = statement && statement.totalAssets > 0 ? Math.round((grandTotal / statement.totalAssets) * 100) : null;

  const goldGrams = heldGold.filter((h) => h.type !== 'GOLD_ETF').reduce((s, h) => s + h.quantityGrams, 0);
  const goldUnits = heldGold.filter((h) => h.type === 'GOLD_ETF').reduce((s, h) => s + h.quantityGrams, 0);
  const latestGold = heldGold.filter((h) => PER_GRAM_GOLD_TYPES.has(h.type))
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];

  const ownerName = (userId?: string) =>
    members.find((m) => m.id === userId)?.name ?? (userId === user?.id ? user?.name : '') ?? '';

  const saleOptions: SaleOption[] = activeTab === 'vehicles'
    ? heldVehicles.map((a) => ({ key: `asset:${a.id}`, label: a.name, suggestedPrice: a.value }))
    : [
        ...heldProperties.map((p) => propertySaleOption(p, `re:${p.id}`)),
        ...heldGold.map((h) => goldSaleOption(h, {
          key: `gold:${h.id}`,
          label: h.description || GOLD_KIND_ROWS.find((k) => k.type === h.type)?.label || h.type,
          owner: firstName(ownerName(h.userId)),
          value: goldValue(h),
        })),
        ...[...heldVehicles, ...heldOther].map((a) => ({ key: `asset:${a.id}`, label: a.name, suggestedPrice: a.value })),
      ];

  const tabs = (
    <PageTabs
      label="Assets sections"
      tabs={TABS.map((id) => ({ id, label: TAB_META[id].label }))}
      value={activeTab}
      onChange={setActiveTab}
      panelId={panelId}
    />
  );

  if (ActiveChild) {
    return (
      <div {...tabPanelProps(panelId, activeTab)}>
        <ActiveChild viewUserId={viewUserId} tabs={tabs} />
      </div>
    );
  }

  function renderAssetActions(a: Asset) {
    return (
      <div className="flex items-center gap-0.5">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(a)} title="Edit item" aria-label={`Edit ${a.name}`}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
        </Button>
        {!a.soldAt && (
          <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => setSaleKey(`asset:${a.id}`)} title="Record sale" aria-label={`Sell ${a.name}`}>
            Sell
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => deleteMutation.mutate(a.id)} title="Delete" aria-label={`Delete ${a.name}`}>
          <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  /** The Vehicles tab's full card: every stored detail, the chips, and the actions. */
  function renderVehicleCard(a: Asset) {
    return (
      <div key={a.id} data-card="" className={cn('space-y-3 rounded-3xl border border-border bg-card p-5', a.soldAt && 'opacity-75')}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', ASSET_TYPE_COLORS[a.assetType] ?? CHIP_COLOR_FALLBACK)}>
                {ASSET_TYPES[a.assetType] ?? a.assetType}
              </span>
              {a.vehicleType && (
                <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', VEHICLE_TYPE_COLORS[a.vehicleType] ?? CHIP_COLOR_FALLBACK)}>
                  {VEHICLE_TYPES[a.vehicleType]}
                </span>
              )}
              {a.fuelType && (
                <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', FUEL_TYPE_COLORS[a.fuelType] ?? CHIP_COLOR_FALLBACK)}>
                  {FUEL_TYPES[a.fuelType]}
                </span>
              )}
              {a.soldAt && (
                <span className="rounded-full bg-track px-2 py-0.5 text-xs font-medium text-subtle">Sold {formatDate(a.soldAt)}</span>
              )}
            </div>
            <h3 className="mt-2 font-display text-lg font-semibold">{a.name}</h3>
            {(a.make || a.model) && <p className="text-xs text-muted-foreground">{[a.make, a.model].filter(Boolean).join(' ')}</p>}
            {a.registrationNumber && <p className="text-xs text-muted-foreground">{a.registrationNumber}</p>}
            {a.purchaseDate && <p className="text-xs text-muted-foreground">Bought {formatDate(a.purchaseDate)}</p>}
            {a.insurancePolicy && (
              <p className="text-xs text-muted-foreground">
                {a.insurancePolicy.providerName} · {a.insurancePolicy.policyName}
                {a.insurancePolicy.endDate && ` (till ${formatDate(a.insurancePolicy.endDate)})`}
              </p>
            )}
          </div>
          {renderAssetActions(a)}
        </div>
        <div className="text-sm">
          <p className="text-xs text-muted-foreground">{a.soldAt ? 'Sale price' : "Today's value"}</p>
          <Rupees amount={a.soldAt ? a.salePrice ?? 0 : a.value} className="figure text-xl" />
        </div>
        {a.loans && a.loans.length > 0 && (
          <p className="border-t border-border pt-2 text-xs text-muted-foreground">Secures: {a.loans.map((l) => l.lenderName).join(', ')}</p>
        )}
        {a.notes && <p className="text-xs text-muted-foreground">{a.notes}</p>}
      </div>
    );
  }

  /** The overview's vehicle row, as drawn in the VEHICLES card. */
  function renderVehicleRow(a: Asset) {
    const title = [a.make && a.model ? `${a.make} ${a.model}` : a.name, a.fuelType ? FUEL_TYPES[a.fuelType].toLowerCase() : null].filter(Boolean).join(' · ');
    const facts = [maskedPlate(a.registrationNumber), a.purchaseDate ? String(new Date(a.purchaseDate).getFullYear()) : null, firstName(ownerName(a.userId))]
      .filter(Boolean).join(' · ');
    const loan = a.loans?.[0];
    return (
      <li key={a.id} className="flex items-start gap-3.5 py-5 first:pt-4">
        <span aria-hidden="true" className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', a.fuelType === 'ELECTRIC' ? 'bg-success/[0.12] text-success-ink' : 'bg-cyan/[0.12] text-cyan-ink')}>
          <Car className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => openEdit(a)} className="max-w-full truncate text-left font-semibold hover:underline" title="Edit item">
            {title}
          </button>
          {facts && <p className="truncate text-xs text-muted-foreground">{facts}</p>}
          <p className="text-xs text-muted-foreground">
            {a.insurancePolicy?.endDate
              ? <>Insured till {monthYear(a.insurancePolicy.endDate)}</>
              : a.insurancePolicy ? <>Insured with {a.insurancePolicy.providerName}</> : <>No policy linked · <button type="button" className="text-primary-text hover:underline" onClick={() => openEdit(a)}>add the policy</button></>}
            {loan && (
              <> · <Link to="/loans" className="font-semibold text-primary-text hover:underline">
                {loan.lenderName} {LOAN_LABEL[loan.loanType] ?? 'loan'} <Rupees amount={loan.outstandingBalance} />
              </Link></>
            )}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <Rupees amount={a.value} className="font-bold" />
          <p className="text-xs text-muted-foreground">today&apos;s value</p>
        </div>
      </li>
    );
  }

  function renderPropertyCard(p: RealEstateProperty) {
    const use = propertyUse(p);
    const gain = propertyValue(p) - propertyPaid(p);
    const city = p.location.split(',')[0]?.trim();
    return (
      <div key={p.id} data-card="" className="flex min-w-0 flex-col rounded-3xl border border-border bg-card p-6">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', p.propertyType === 'LAND' || p.propertyType === 'PLOT' ? 'bg-success/[0.12] text-success-ink' : 'bg-primary/[0.08] text-primary-text')}>
            <Building2 className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold">{p.propertyName}</h3>
            <p className="truncate text-xs text-muted-foreground">{[PROPERTY_TYPE_LABEL[p.propertyType] ?? p.propertyType, city].filter(Boolean).join(' · ')}</p>
          </div>
          {use && (
            <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold', use.tone)}>
              {use.label === 'Let out' && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
              {use.label}
            </span>
          )}
        </div>
        <Rupees amount={propertyValue(p)} className="figure mt-4 text-[28px] leading-tight" />
        <p className="mt-2 text-sm text-muted-foreground">
          Bought {monthYear(p.purchaseDate)} for <Rupees amount={propertyPaid(p)} /> ·{' '}
          <Rupees amount={gain} signed className={cn('font-bold', gainTone(gain))} />
        </p>
        <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Owners</dt>
            <dd className="truncate text-right">
              {p.owners.length ? p.owners.map((o) => `${firstName(o.name || o.email)} ${Number(o.sharePercent)}%`).join(' · ') : firstName(p.userName) || '—'}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Use</dt>
            <dd className="text-right">
              {use?.label === 'Let out' ? <>Let out · <Rupees amount={p.rentalIncomeMonthly ?? 0} /> / month</> : use?.detail ?? 'Not let out'}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Loan</dt>
            <dd className="text-right">
              {p.loan ? (
                <Link to="/loans" className="font-semibold text-primary-text hover:underline">
                  {p.loan.lenderName} <Rupees amount={p.loan.outstandingBalance} />
                </Link>
              ) : 'None'}
            </dd>
          </div>
        </dl>
      </div>
    );
  }

  function renderOverview() {
    return (
      <div className="space-y-8">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Real estate" dot="bg-primary" value={<Rupees amount={realEstateTotal} />} note={`${heldProperties.length} propert${heldProperties.length === 1 ? 'y' : 'ies'}`} />
          <StatTile
            label="Gold"
            dot="bg-caution"
            value={<Rupees amount={goldTotal} />}
            note={heldGold.length === 0 ? 'None held' : [goldGrams > 0 ? `${Number(goldGrams.toFixed(3)).toLocaleString('en-IN')} g` : null, goldUnits > 0 ? `${Number(goldUnits.toFixed(3)).toLocaleString('en-IN')} ETF units` : null].filter(Boolean).join(' plus ')}
          />
          <StatTile label="Vehicles" dot="bg-cyan" value={<Rupees amount={vehiclesTotal} />} note={`${heldVehicles.length} vehicle${heldVehicles.length === 1 ? '' : 's'}`} />
          <StatTile
            label="Total"
            dot="bg-violet"
            value={<Rupees amount={grandTotal} />}
            note={shareOfAll !== null ? `${shareOfAll}% of everything you own` : heldOther.length > 0 ? `Includes ${heldOther.length} other asset${heldOther.length === 1 ? '' : 's'}` : undefined}
          />
        </div>

        <section aria-labelledby="assets-re-title" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="assets-re-title" className="eyebrow">Real estate</h2>
            <button type="button" onClick={() => setActiveTab('real-estate')} className="text-sm font-semibold text-primary-text hover:underline">Open real estate</button>
          </div>
          {heldProperties.length === 0 ? (
            <p className="rounded-3xl border border-dashed border-border p-6 text-sm text-muted-foreground">
              No property yet. Add a flat, house or plot from the Real estate tab.
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{heldProperties.map(renderPropertyCard)}</div>
          )}
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <section data-card="" aria-labelledby="assets-gold-title" className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
            <div className="flex items-center justify-between gap-3">
              <h2 id="assets-gold-title" className="eyebrow">Gold</h2>
              <button type="button" onClick={() => setActiveTab('gold')} className="text-sm font-semibold text-primary-text hover:underline">Open gold</button>
            </div>
            {heldGold.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No gold yet. Jewellery, coins, SGBs, ETFs and digital gold all go on the Gold tab.</p>
            ) : (
              <>
                <p className="mt-4 flex flex-wrap items-baseline gap-x-2.5">
                  <Rupees amount={goldTotal} className="figure text-[28px] leading-tight" />
                  {latestGold && (
                    <span className="text-sm text-muted-foreground">
                      at <Rupees amount={latestGold.currentPricePerGram} /> / g
                      {latestGold.updatedAt && <> · updated {dayMonth(latestGold.updatedAt)}</>}
                    </span>
                  )}
                </p>
                {/* Decorative: the rows below carry every figure. */}
                <div aria-hidden="true" className="mt-4 flex h-3 gap-1 overflow-hidden">
                  {GOLD_KIND_ROWS.map((k) => {
                    const v = heldGold.filter((h) => h.type === k.type).reduce((s, h) => s + goldValue(h), 0);
                    return v > 0 ? <span key={k.type} className="rounded-[3px]" style={{ flexGrow: v, backgroundColor: k.color }} /> : null;
                  })}
                </div>
                <ul className="mt-5 space-y-4">
                  {GOLD_KIND_ROWS.map((k) => {
                    const rows = heldGold.filter((h) => h.type === k.type);
                    if (rows.length === 0) return null;
                    const qty = rows.reduce((s, h) => s + h.quantityGrams, 0);
                    const q = Number(qty.toFixed(3)).toLocaleString('en-IN');
                    return (
                      <li key={k.type} className="flex items-start gap-3">
                        <span aria-hidden="true" className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: k.color }} />
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold">{k.label}</p>
                          <p className="text-xs text-muted-foreground">{k.short} · {k.type === 'GOLD_ETF' ? `${q} units` : `${q} g`}</p>
                        </div>
                        <Rupees amount={rows.reduce((s, h) => s + goldValue(h), 0)} className="font-bold" />
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>

          <section data-card="" aria-labelledby="assets-vehicles-title" className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h2 id="assets-vehicles-title" className="eyebrow">Vehicles</h2>
              <p className="text-sm text-muted-foreground">Value drops each year; update it at renewal</p>
            </div>
            {heldVehicles.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No vehicles yet. Add one with Add asset.</p>
            ) : (
              <ul className="mt-2 divide-y divide-border border-t border-border">{heldVehicles.map(renderVehicleRow)}</ul>
            )}
          </section>
        </div>

        <section data-card="" aria-labelledby="assets-other-title" className="rounded-3xl border border-border bg-card p-5 sm:p-7">
          <h2 id="assets-other-title" className="eyebrow">Other assets</h2>
          {otherItems.length > 0 && (
            <ul className="mt-3 divide-y divide-border">
              {otherItems.map((a) => (
                <li key={a.id} className={cn('flex items-center gap-3 py-3.5', a.soldAt && 'text-muted-foreground')}>
                  <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet/[0.12] text-violet-ink">
                    <Gem className="h-[18px] w-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-foreground">{a.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[ASSET_TYPES[a.assetType] ?? a.assetType, a.soldAt ? `Sold ${formatDate(a.soldAt)}` : null, a.loans?.length ? `Secures: ${a.loans.map((l) => l.lenderName).join(', ')}` : null, a.notes].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <Rupees amount={a.soldAt ? a.salePrice ?? 0 : a.value} className="shrink-0 font-bold" />
                  {renderAssetActions(a)}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-col gap-4 rounded-2xl border-2 border-dashed border-border p-5 sm:flex-row sm:items-center">
            <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet/[0.12] text-violet-ink">
              <Gem className="h-5 w-5" />
            </span>
            <p className="flex-1 text-sm">
              Art, collectibles, a business stake or anything else of value. Add it once and update the value when it changes.
            </p>
            {!isViewingFamilyWide && (
              <Button variant="outline" className="h-11" onClick={() => openAdd('OTHER')}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Add other asset
              </Button>
            )}
          </div>
        </section>
      </div>
    );
  }

  function renderVehiclesTab() {
    if (vehicles.length === 0) {
      return (
        <div data-card="" className="rounded-3xl border border-border bg-card">
          <EmptyState
            icon={Car}
            title="No vehicles yet"
            description="Add a car or two-wheeler with its registration, insurance and today's value."
            actionLabel={isViewingFamilyWide ? undefined : 'Add vehicle'}
            onAction={isViewingFamilyWide ? undefined : () => openAdd('VEHICLE')}
          />
        </div>
      );
    }
    return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{vehicles.map(renderVehicleCard)}</div>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={onOverview ? 'Things you own outside bank and market accounts' : `Assets › Vehicles · ${heldVehicles.length} vehicle${heldVehicles.length === 1 ? '' : 's'}`}
        title={onOverview ? 'Assets' : 'Vehicles'}
        actions={<>
          <Button variant="outline" className="h-11" onClick={() => setSaleKey('')} disabled={saleOptions.length === 0}>Record a sale</Button>
          {!isViewingFamilyWide && (
            <Button className="h-11" onClick={() => openAdd(onOverview ? 'GOLD' : 'VEHICLE')}>
              <Plus className="h-4 w-4" aria-hidden="true" /> {onOverview ? 'Add asset' : 'Add vehicle'}
            </Button>
          )}
        </>}
      >
        {tabs}
      </PageHeader>

      <div {...tabPanelProps(panelId, activeTab)}>
        {onOverview ? renderOverview() : renderVehiclesTab()}
      </div>

      {saleKey !== undefined && (
        <RecordSaleDialog
          options={saleKey ? (() => {
            const a = assets.find((x) => `asset:${x.id}` === saleKey);
            return a ? [{ key: saleKey, label: a.name, suggestedPrice: a.value }] : [];
          })() : saleOptions}
          initialKey={saleKey || undefined}
          isPending={sellMutation.isPending}
          onConfirm={(key, salePrice, date) => sellMutation.mutate({ key, salePrice, date })}
          onClose={() => setSaleKey(undefined)}
        />
      )}

      {addKind && (
        <AddAssetDialog
          initialKind={addKind}
          targetUserId={viewUserId}
          ownerOptions={members.map((m) => ({ id: m.id, name: m.name }))}
          onClose={() => setAddKind(null)}
        />
      )}

      {showForm && editingAsset && (
        <ModalScope onClose={closeForm}>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
            <div role="dialog" aria-modal="true" aria-labelledby="asset-form-title" className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-popover">
              <h2 id="asset-form-title" className="mb-4 text-xl font-semibold">Edit asset</h2>
              <form
                onSubmit={form.handleSubmit((data) => updateMutation.mutate({ id: editingAsset.id, data }))}
                className="space-y-4"
              >
                <div className="space-y-1">
                  <Label htmlFor="asset-type" required>Type</Label>
                  {/* GOLD is excluded here — a real gold holding belongs on the Gold tab
                      (grams/price-per-gram/P&L), and letting this generic form create a
                      bare GOLD asset would be a strictly worse duplicate record. Kept
                      selectable only when editing an asset that is ALREADY GOLD (created
                      via the Loans collateral picker, which still offers the full
                      ASSET_TYPES map — that flow is unaffected by this exclusion), so an
                      uncontrolled <select> can't silently fall back to its first option
                      and rewrite the asset's type on save. */}
                  <select id="asset-type" {...form.register('assetType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                    {Object.entries(ASSET_TYPES)
                      .filter(([v]) => v !== 'GOLD' || editingAsset.assetType === 'GOLD')
                      .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="asset-name" required>Name</Label>
                  <Input id="asset-name" {...form.register('name')} placeholder={watchedAssetType === 'VEHICLE' ? 'e.g. Honda City' : 'e.g. Painting'} />
                  {form.formState.errors.name && <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="asset-value" required>Current Value (₹)</Label>
                  <Input id="asset-value" {...form.register('value')} type="number" step="1000" />
                </div>
                {watchedAssetType === 'VEHICLE' && (
                  <div className="space-y-1">
                    <Label htmlFor="asset-vehicle-type" required>Vehicle Type</Label>
                    <select id="asset-vehicle-type" {...form.register('vehicleType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      <option value="">Select…</option>
                      {Object.entries(VEHICLE_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    {form.formState.errors.vehicleType && <p className="text-xs text-destructive">{form.formState.errors.vehicleType.message}</p>}
                  </div>
                )}
                {watchedAssetType === 'VEHICLE' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="asset-make">Make (optional)</Label>
                        <Input id="asset-make" {...form.register('make')} placeholder="Honda" />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="asset-model">Model (optional)</Label>
                        <Input id="asset-model" {...form.register('model')} placeholder="City" />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="asset-registration">Registration Number (optional)</Label>
                      <Input id="asset-registration" {...form.register('registrationNumber')} placeholder="KA01AB1234" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="asset-fuel-type">Fuel Type (optional)</Label>
                      <select id="asset-fuel-type" {...form.register('fuelType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                        <option value="">Select…</option>
                        {Object.entries(FUEL_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="asset-insurance">Insurance Policy (optional)</Label>
                      {/* Controlled, unlike vehicleType/fuelType above: those two select
                          from static maps that render synchronously on mount, so RHF's
                          register-driven uncontrolled value applies cleanly. This one's
                          options arrive from an async query gated on the form being open,
                          so an uncontrolled select would apply openEdit's reset value
                          before the matching <option> exists and silently fail to select
                          it once the options do arrive. */}
                      <select
                        id="asset-insurance"
                        {...form.register('insurancePolicyId')}
                        value={watchedInsurancePolicyId ?? ''}
                        onChange={(e) => form.setValue('insurancePolicyId', e.target.value)}
                        className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                      >
                        <option value="">Not linked</option>
                        {vehiclePolicies.map((p) => (
                          <option key={p.id} value={p.id}>{p.providerName} · {p.policyName}</option>
                        ))}
                      </select>
                      {isPoliciesError && (
                        <p className="text-xs text-destructive">
                          Couldn't load insurance policies — an existing link won't show here, but is unaffected.
                        </p>
                      )}
                    </div>
                  </>
                )}
                <div className="space-y-1">
                  <Label htmlFor="asset-purchase-date">Purchase Date (optional)</Label>
                  <Input id="asset-purchase-date" {...form.register('purchaseDate')} type="date" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="asset-notes">Notes (optional)</Label>
                  <Input id="asset-notes" {...form.register('notes')} />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={closeForm}>Cancel</Button>
                  <Button type="submit" disabled={updateMutation.isPending}>
                    Save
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
