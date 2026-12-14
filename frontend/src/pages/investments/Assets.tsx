import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Car, Coins, Gem, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { Button, SmallButton } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { KV } from '@/components/shared/SectionHead';
import { Pill } from '@/components/shared/Pill';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatTile } from '@/components/shared/StatTile';
import { EmptyState } from '@/components/shared/EmptyState';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { PageTabs, tabPanelProps, usePanelId } from '@/components/shared/PageTabs';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { cn } from '@/lib/utils';
import { toDateInputValue, formatDate } from '@/lib/dateFormat';
import { assetsApi, ASSET_TYPES, VEHICLE_TYPES, FUEL_TYPES, type Asset } from '@/api/assets';
import { investmentsApi, type GoldHolding, type RealEstateProperty } from '@/api/investments';
import { ASSET_TYPE_COLORS, CHIP_COLOR_FALLBACK, FUEL_TYPE_COLORS, TONE, VEHICLE_TYPE_COLORS, type Tone } from '@/lib/chipColors';
import { insuranceApi } from '@/api/insurance';
import GoldPage from '@/pages/investments/Gold';
import RealEstatePage from '@/pages/investments/RealEstate';
import { RecordSaleDialog, goldSaleOption, propertySaleOption, type SaleOption } from '@/components/investments/RecordSaleDialog';
import { AddAssetDialog, type AssetKind } from '@/components/investments/AddAssetDialog';
import { Rupees, firstName } from '@/components/investments/parts';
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
  assets: { label: 'All', Child: null },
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
  // undefined: closed. A key: the Sell on that row or card.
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

  // All three run on every tab: each tab pill shows its count, as in the mock. The Gold
  // and Real estate tabs use the same keys, so switching tabs reads the cache.
  const { data: allAssets = [] } = useQuery({
    queryKey: ['assets', viewUserId],
    queryFn: () => assetsApi.getAll(viewUserId),
  });
  const { data: goldData } = useQuery({
    queryKey: ['gold', viewUserId],
    queryFn: () => investmentsApi.getGold(viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  const { data: reData } = useQuery({
    queryKey: ['realestate', viewUserId],
    queryFn: () => investmentsApi.getRealEstate(viewUserId ? { targetUserId: viewUserId } : undefined),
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

  const ownerName = (userId?: string) =>
    members.find((m) => m.id === userId)?.name ?? (userId === user?.id ? user?.name : '') ?? '';

  // Every row's Sell opens the one dialog with that row's key.
  const saleOptions: SaleOption[] = [
        ...heldProperties.map((p) => propertySaleOption(p, `re:${p.id}`)),
        ...heldGold.map((h) => goldSaleOption(h, {
          key: `gold:${h.id}`,
          label: h.description || GOLD_KIND_ROWS.find((k) => k.type === h.type)?.label || h.type,
          owner: firstName(ownerName(h.userId)),
          value: goldValue(h),
        })),
        ...[...heldVehicles, ...heldOther].map((a) => ({ key: `asset:${a.id}`, label: a.name, suggestedPrice: a.value })),
      ];

  const counts: Record<AssetsTab, number> = {
    assets: heldProperties.length + heldGold.length + heldVehicles.length + heldOther.length,
    gold: heldGold.length,
    'real-estate': heldProperties.length,
    vehicles: heldVehicles.length,
  };
  const tabs = (
    <PageTabs
      label="Assets sections"
      tabs={TABS.map((id) => ({ id, label: TAB_META[id].label, count: counts[id] }))}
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
      <div className="flex shrink-0 items-center gap-0.5">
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

  /** The owner as the mock's owner tag: avatar and first name, or "Joint". */
  function ownerTag(userId?: string, joint?: boolean) {
    if (joint) return <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">Joint</span>;
    const name = ownerName(userId);
    if (!name) return null;
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px]">
        <MemberAvatar name={name} color={members.find((m) => m.id === userId)?.colorTag} />
        {firstName(name)}
      </span>
    );
  }

  /** A Vehicles tab card: the mock's layout, with what is stored (no PUC or purchase price). */
  function renderVehicleCard(a: Asset) {
    const year = a.purchaseDate ? String(new Date(a.purchaseDate).getFullYear()) : null;
    const loan = a.loans?.[0];
    return (
      <Card key={a.id} role="article" aria-label={a.name} className={cn('p-5 sm:p-6', a.soldAt && 'opacity-75')}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-[19px] font-semibold">{a.name}</h3>
            <p className="text-[13px] text-muted-foreground">
              {[year, a.fuelType ? FUEL_TYPES[a.fuelType] : null, maskedPlate(a.registrationNumber)].filter(Boolean).join(', ') || 'Vehicle'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {ownerTag(a.userId)}
            {renderAssetActions(a)}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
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
          {a.soldAt && <Pill tone="slate">Sold {formatDate(a.soldAt)}</Pill>}
        </div>
        <div className="mt-4">
          <p className="text-[12.5px] text-muted-foreground">{a.soldAt ? 'Sale price' : 'Value today'}</p>
          <Rupees amount={a.soldAt ? a.salePrice ?? 0 : a.value} className="font-display text-[22px] font-semibold" />
        </div>
        <dl className="mt-4 border-t border-border pt-1">
          {(a.make || a.model) && <KV k="Make">{[a.make, a.model].filter(Boolean).join(' ')}</KV>}
          {a.purchaseDate && <KV k="Bought">{formatDate(a.purchaseDate)}</KV>}
          <KV k="Insurance">
            {a.insurancePolicy
              ? <>{a.insurancePolicy.providerName}{a.insurancePolicy.endDate ? `, renews ${formatDate(a.insurancePolicy.endDate)}` : `, ${a.insurancePolicy.policyName}`}</>
              : <button type="button" className="font-medium text-primary-text hover:underline" onClick={() => openEdit(a)}>Link a policy</button>}
          </KV>
          <KV k="Loan">
            {loan
              ? <Link to="/loans" className="text-primary-text hover:underline">{loan.lenderName} {LOAN_LABEL[loan.loanType] ?? 'loan'}, <Rupees amount={loan.outstandingBalance} /> left</Link>
              : 'None'}
          </KV>
        </dl>
        {a.notes && <p className="mt-2 text-[12.5px] text-muted-foreground">{a.notes}</p>}
      </Card>
    );
  }

  /** One line of the All tab's list: everything held, whichever tracker keeps it. */
  type Line = {
    key: string; name: string; kind: string; detail: string; tone: Tone; icon: typeof Gem;
    value: number; owner: ReactNode; open: () => void; asset?: Asset;
  };
  const lines: Line[] = [
    ...heldProperties.map((p): Line => ({
      key: `re:${p.id}`, name: p.propertyName, kind: 'Real estate', tone: 'violet', icon: Building2,
      detail: [propertyUse(p)?.label ?? PROPERTY_TYPE_LABEL[p.propertyType] ?? p.propertyType, p.location.split(',')[0]?.trim()].filter(Boolean).join(', '),
      value: propertyValue(p), owner: ownerTag(p.userId, p.owners.length > 1), open: () => setActiveTab('real-estate'),
    })),
    ...heldGold.map((h): Line => {
      const kind = GOLD_KIND_ROWS.find((k) => k.type === h.type);
      const qty = Number(h.quantityGrams.toFixed(3)).toLocaleString('en-IN');
      return {
        key: `gold:${h.id}`, name: h.description || kind?.label || h.type, kind: 'Gold', tone: 'amber', icon: Coins,
        detail: `${h.type === 'GOLD_ETF' ? `${qty} units` : `${qty} g`}, ${kind?.short ?? h.type}`,
        value: goldValue(h), owner: ownerTag(h.userId), open: () => setActiveTab('gold'),
      };
    }),
    ...heldVehicles.map((a): Line => ({
      key: `asset:${a.id}`, name: a.name, kind: 'Vehicle', tone: 'slate', icon: Car, asset: a,
      detail: [a.purchaseDate ? String(new Date(a.purchaseDate).getFullYear()) : null, maskedPlate(a.registrationNumber)].filter(Boolean).join(', ') || (a.vehicleType ? VEHICLE_TYPES[a.vehicleType] : 'Vehicle'),
      value: a.value, owner: ownerTag(a.userId), open: () => setActiveTab('vehicles'),
    })),
    ...heldOther.map((a): Line => ({
      key: `asset:${a.id}`, name: a.name, kind: ASSET_TYPES[a.assetType] ?? a.assetType, tone: 'pink', icon: Gem, asset: a,
      detail: [a.loans?.length ? `secures ${a.loans.map((l) => l.lenderName).join(', ')}` : null, a.notes].filter(Boolean).join(', ') || 'Added by hand',
      value: a.value, owner: ownerTag(a.userId), open: () => openEdit(a),
    })),
  ].sort((x, y) => y.value - x.value);
  const classes = ([
    { id: 'real-estate', label: 'Real estate', tone: 'violet', value: realEstateTotal, n: heldProperties.length },
    { id: 'gold', label: 'Gold', tone: 'amber', value: goldTotal, n: heldGold.length },
    { id: 'vehicles', label: 'Vehicles', tone: 'slate', value: vehiclesTotal, n: heldVehicles.length },
    { id: 'other', label: 'Other', tone: 'pink', value: otherTotal, n: heldOther.length },
  ] as const).filter((c) => c.n > 0);
  const shareOf = (v: number) => (grandTotal > 0 ? `${Math.round((v / grandTotal) * 100)}% of physical assets` : undefined);

  function renderOverview() {
    return (
      <div className="space-y-5">
        <section aria-label="Asset summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Physical assets" value={<Rupees amount={grandTotal} />} note={`${lines.length} thing${lines.length === 1 ? '' : 's'} you own`} />
          {classes.map((c) => <StatTile key={c.id} label={c.label} value={<Rupees amount={c.value} />} note={shareOf(c.value)} />)}
        </section>

        <Card role="region" aria-labelledby="assets-all-title" className="p-5 sm:p-6">
          <CardHead id="assets-all-title" title="Everything you own outside the bank" sub="Investments and deposits are on their own pages" />
          {lines.length === 0 ? (
            <p className="mt-5 text-sm text-muted-foreground">Nothing yet. Add a property, gold, a vehicle or anything else of value with Add asset.</p>
          ) : (
            <>
              {/* Decorative: every figure is in the tiles and the list. */}
              <div aria-hidden="true" className="mt-4 flex h-3 gap-[3px]">
                {classes.map((c) => <div key={c.id} className={cn('rounded-[4px]', TONE[c.tone].fill)} style={{ width: `${(c.value / (grandTotal || 1)) * 100}%` }} />)}
              </div>
              <ul className="mt-4 divide-y divide-border">
                {lines.map((l) => {
                  const Icon = l.icon;
                  return (
                    <li key={l.key} className="flex items-center gap-3 py-3">
                      <span aria-hidden="true" className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', TONE[l.tone].tint, TONE[l.tone].ink)}>
                        <Icon className="h-[19px] w-[19px]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <button type="button" onClick={l.open} className="max-w-full truncate text-left font-medium hover:underline">{l.name}</button>
                        <p className="truncate text-[12.5px] text-muted-foreground">{l.kind}, {l.detail}</p>
                      </div>
                      <span className="hidden sm:block">{l.owner}</span>
                      <Rupees amount={l.value} className="w-[120px] shrink-0 text-right font-semibold" />
                      {l.asset && !l.asset.soldAt && l.asset.assetType !== 'VEHICLE' ? renderAssetActions(l.asset) : (
                        <Button variant="ghost" size="sm" className="h-8 shrink-0 px-2" onClick={() => setSaleKey(l.key)} title="Record sale" aria-label={`Sell ${l.name}`}>
                          Sell
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <div className="mt-4 flex flex-col gap-3 rounded-2xl bg-muted p-4 sm:flex-row sm:items-center">
            <p className="flex-1 text-[13px] text-muted-foreground">
              Art, collectibles, a business stake or anything else of value: add it once and update the value when it changes.
            </p>
            {!isViewingFamilyWide && (
              <SmallButton onClick={() => openAdd('OTHER')}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Add other asset
              </SmallButton>
            )}
          </div>
        </Card>
      </div>
    );
  }

  function renderVehiclesTab() {
    if (vehicles.length === 0) {
      return (
        <EmptyState
          card
          icon={Car}
          title="No vehicles yet"
          description="Add a car or two-wheeler with its registration, insurance and today's value."
          actionLabel={isViewingFamilyWide ? undefined : 'Add vehicle'}
          onAction={isViewingFamilyWide ? undefined : () => openAdd('VEHICLE')}
        />
      );
    }
    return <div className="grid gap-5 md:grid-cols-2">{vehicles.map(renderVehicleCard)}</div>;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={onOverview ? 'Things you own outside bank and market accounts' : `Vehicles, ${heldVehicles.length} held. Value drops each year: update it at renewal`}
        title="Assets"
        action={!isViewingFamilyWide && (
          <HeaderAction label={onOverview ? 'Add asset' : 'Add vehicle'} onClick={() => openAdd(onOverview ? 'GOLD' : 'VEHICLE')} />
        )}
      >
        {tabs}
      </PageHeader>

      <div {...tabPanelProps(panelId, activeTab)}>
        {onOverview ? renderOverview() : renderVehiclesTab()}
      </div>

      {saleKey !== undefined && (
        <RecordSaleDialog
          options={saleOptions.filter((o) => o.key === saleKey)}
          initialKey={saleKey}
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
