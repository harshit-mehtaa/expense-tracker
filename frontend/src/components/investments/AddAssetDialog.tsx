import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import { assetsApi, FUEL_TYPES, type FuelType, type VehicleType } from '@/api/assets';
import { investmentsApi, PER_GRAM_GOLD_TYPES } from '@/api/investments';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { invalidateNetWorth } from '@/lib/queryInvalidation';
import { formatINRWhole } from '@/lib/indianFormat';
import { toDateInputValue } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';

export type AssetKind = 'GOLD' | 'REAL_ESTATE' | 'VEHICLE' | 'OTHER';
type GoldType = 'PHYSICAL' | 'SGB' | 'GOLD_ETF' | 'DIGITAL';
type PropertyType = 'RESIDENTIAL' | 'COMMERCIAL' | 'LAND' | 'PLOT';

const KINDS = [
  { value: 'GOLD', label: 'Gold' },
  { value: 'REAL_ESTATE', label: 'Real estate' },
  { value: 'VEHICLE', label: 'Vehicle' },
  { value: 'OTHER', label: 'Other' },
] as const;
const GOLD_KINDS = [
  { value: 'PHYSICAL', label: 'Physical' },
  { value: 'SGB', label: 'Sovereign gold bond' },
  { value: 'GOLD_ETF', label: 'Gold ETF' },
  { value: 'DIGITAL', label: 'Digital' },
] as const;
const VEHICLE_KINDS = [
  { value: 'FOUR_WHEELER', label: 'Four-wheeler' },
  { value: 'TWO_WHEELER', label: 'Two-wheeler' },
  { value: 'OTHER', label: 'Other' },
] as const;
const PROPERTY_TYPES: Record<PropertyType, string> = { RESIDENTIAL: 'Residential', COMMERCIAL: 'Commercial', LAND: 'Land', PLOT: 'Plot' };
const CTA: Record<AssetKind, string> = { GOLD: 'Add gold', REAL_ESTATE: 'Add real estate', VEHICLE: 'Add vehicle', OTHER: 'Add asset' };
const DONE: Record<AssetKind, string> = { GOLD: 'Gold added', REAL_ESTATE: 'Property added', VEHICLE: 'Vehicle added', OTHER: 'Asset added' };

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const positive = (s: string) => { const n = num(s); return Number.isFinite(n) && n > 0; };

/** Equal shares that add up to exactly 100: the last owner takes the rounding. */
export function equalOwnerShares(ids: string[]) {
  const each = Math.floor((100 / ids.length) * 100) / 100;
  return ids.map((userId, i) => ({
    userId,
    sharePercent: i === ids.length - 1 ? Number((100 - each * (ids.length - 1)).toFixed(2)) : each,
  }));
}

/** "Honda City ZX" → make Honda, model City ZX. One word is the make alone. */
export function splitMakeModel(text: string): { make?: string; model?: string } {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return {};
  const at = t.indexOf(' ');
  return at < 0 ? { make: t } : { make: t.slice(0, at), model: t.slice(at + 1) };
}

/**
 * Add asset: one dialog for gold, real estate, vehicles and anything else, each sent to
 * the tracker that owns it (gold and property have their own; vehicles and the rest are
 * plain assets). Editing stays on each tab's own form.
 *
 * Gold is stored per gram, so "Bought for" is divided by the weight, and today's price
 * starts from what the owner's other gold is priced at.
 */
export function AddAssetDialog({ initialKind, targetUserId, ownerOptions, onClose }: {
  initialKind: AssetKind;
  /** Whose it is when an admin is looking at one member. */
  targetUserId?: string;
  /** Who can own it; only an admin picks. */
  ownerOptions: Array<{ id: string; name: string }>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const self = { id: user?.id ?? '', name: user?.name ?? 'You' };
  const owners = isAdmin && ownerOptions.length ? ownerOptions : [self];

  const [kind, setKind] = useState<AssetKind>(initialKind);
  const [pickedOwner, setOwnerId] = useState<string>();
  // The signed-in user loads after the first render, so the default is read each time.
  const ownerId = pickedOwner ?? targetUserId ?? self.id;
  const [submitted, setSubmitted] = useState(false);
  const today = toDateInputValue(new Date());

  // Gold
  const [goldType, setGoldType] = useState<GoldType>('PHYSICAL');
  const [description, setDescription] = useState('');
  const [weight, setWeight] = useState('');
  const [boughtFor, setBoughtFor] = useState('');
  const [boughtOn, setBoughtOn] = useState('');
  const [priceToday, setPriceToday] = useState('');
  const [priceTouched, setPriceTouched] = useState(false);
  // Real estate
  const [name, setName] = useState('');
  const [propertyType, setPropertyType] = useState<PropertyType>('RESIDENTIAL');
  const [city, setCity] = useState('');
  const [letOut, setLetOut] = useState(false);
  const [rent, setRent] = useState('');
  const [valueToday, setValueToday] = useState('');
  const [pickedCoOwners, setCoOwners] = useState<string[] | null>(null);
  const coOwners = pickedCoOwners ?? [ownerId];
  // Vehicle and other
  const [vehicleType, setVehicleType] = useState<VehicleType>('FOUR_WHEELER');
  const [makeModel, setMakeModel] = useState('');
  const [registration, setRegistration] = useState('');
  const [fuel, setFuel] = useState<FuelType | ''>('');
  const [note, setNote] = useState('');

  const etf = goldType === 'GOLD_ETF';
  const { data: goldData } = useQuery({
    queryKey: ['gold', ownerId],
    queryFn: () => investmentsApi.getGold({ targetUserId: ownerId }),
    enabled: kind === 'GOLD' && !!ownerId,
  });
  // Today's price from the owner's latest held gold of the same pricing (per gram, or
  // an ETF's per unit), until the user types their own.
  const knownPrice = (goldData?.holdings ?? [])
    .filter((h) => !h.soldAt && PER_GRAM_GOLD_TYPES.has(h.type) === !etf)
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0]?.currentPricePerGram;
  useEffect(() => {
    if (!priceTouched) setPriceToday(knownPrice ? String(knownPrice) : '');
  }, [knownPrice, priceTouched]);


  const errors: Record<string, string> = {};
  if (kind === 'GOLD') {
    if (!description.trim()) errors.description = 'Say what it is';
    if (!positive(weight)) errors.weight = etf ? 'Enter the units' : 'Enter the weight in grams';
    if (!positive(boughtFor)) errors.boughtFor = 'Enter what you paid';
    if (!boughtOn) errors.boughtOn = 'Pick the date';
    else if (boughtOn > today) errors.boughtOn = 'Can’t be in the future';
    if (!positive(priceToday)) errors.priceToday = etf ? 'Enter the price of one unit today' : 'Enter today’s price of a gram';
  } else if (kind === 'REAL_ESTATE') {
    if (!name.trim()) errors.name = 'Give it a name';
    if (!city.trim()) errors.city = 'Enter the city';
    if (!positive(boughtFor)) errors.boughtFor = 'Enter what you paid';
    if (!boughtOn) errors.boughtOn = 'Pick the date';
    else if (boughtOn > today) errors.boughtOn = 'Can’t be in the future';
    if (!positive(valueToday)) errors.valueToday = 'Enter what it’s worth today';
    if (letOut && !positive(rent)) errors.rent = 'Enter the rent a month';
    if (coOwners.length === 0) errors.coOwners = 'Pick at least one owner';
  } else {
    if (kind === 'VEHICLE' ? !makeModel.trim() : !name.trim()) errors.name = kind === 'VEHICLE' ? 'Enter the make and model' : 'Give it a name';
    if (!(num(valueToday) >= 0)) errors.valueToday = 'Enter what it’s worth today';
    if (kind === 'VEHICLE' && boughtOn > today) errors.boughtOn = 'Can’t be in the future';
  }
  const shown = (k: string) => (submitted ? errors[k] : undefined);

  const forOwner = isAdmin ? { targetUserId: ownerId } : undefined;
  const save = useMutation({
    mutationFn: () => {
      if (kind === 'GOLD') {
        const grams = num(weight);
        return investmentsApi.createGold({
          type: goldType,
          description: description.trim(),
          quantityGrams: grams,
          purchasePricePerGram: Number((num(boughtFor) / grams).toFixed(2)),
          currentPricePerGram: num(priceToday),
          purchaseDate: boughtOn,
        }, forOwner);
      }
      if (kind === 'REAL_ESTATE') {
        return investmentsApi.createRealEstate({
          propertyName: name.trim(),
          propertyType,
          location: city.trim(),
          purchasePrice: num(boughtFor),
          currentValue: num(valueToday),
          purchaseDate: boughtOn,
          rentalIncomeMonthly: letOut ? num(rent) : null,
          owners: equalOwnerShares(coOwners),
        }, forOwner);
      }
      if (kind === 'VEHICLE') {
        return assetsApi.create({
          assetType: 'VEHICLE',
          name: makeModel.trim().replace(/\s+/g, ' '),
          ...splitMakeModel(makeModel),
          vehicleType,
          value: num(valueToday),
          ...(registration.trim() ? { registrationNumber: registration.trim().toUpperCase() } : {}),
          ...(fuel ? { fuelType: fuel } : {}),
          ...(boughtOn ? { purchaseDate: boughtOn } : {}),
        }, forOwner);
      }
      return assetsApi.create({
        assetType: 'OTHER',
        name: name.trim(),
        value: num(valueToday),
        ...(note.trim() ? { notes: note.trim() } : {}),
      }, forOwner);
    },
    onSuccess: () => {
      if (kind === 'GOLD') qc.invalidateQueries({ queryKey: ['gold'] });
      if (kind === 'REAL_ESTATE') qc.invalidateQueries({ queryKey: ['realestate'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      invalidateNetWorth(qc);
      toast({ title: DONE[kind], variant: 'success' });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };

  const ownerField = (
    <Field id="asset-owner" label="Owner" required>
      <select id="asset-owner" className={FIELD} value={ownerId} disabled={!isAdmin} onChange={(e) => setOwnerId(e.target.value)}>
        {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </Field>
  );
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `${k}-error` } : {});
  const goldValue = positive(weight) && positive(priceToday) ? num(weight) * num(priceToday) : null;
  const serverError = (save.error as any)?.response?.data?.message as string | undefined;

  return (
    <Dialog
      title="Add asset"
      subtitle="Pick a kind; the form changes to match"
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>{CTA[kind]}</Button>
      </>}
    >
      <Segmented label="Kind of asset" value={kind} onChange={(k) => { setKind(k); setSubmitted(false); }} options={KINDS} />

      {kind === 'GOLD' && (<>
        <div className="flex flex-col gap-1.5">
          <span id="gold-kind-label" className="text-[13px] font-semibold text-subtle">Kind of gold</span>
          <Segmented labelledBy="gold-kind-label" value={goldType} onChange={setGoldType} options={GOLD_KINDS} />
        </div>
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field id="description" label="Description" required error={shown('description')}>
            <input id="description" data-autofocus className={FIELD} placeholder="Gold bangles, set of 4" value={description} onChange={(e) => setDescription(e.target.value)} {...err('description')} />
          </Field>
          {ownerField}
          <Field id="weight" label={etf ? 'Units' : 'Weight'} required hint={etf ? undefined : 'In grams'} error={shown('weight')}>
            <input id="weight" inputMode="decimal" className={FIELD} value={weight} onChange={(e) => setWeight(e.target.value)} {...err('weight')} />
          </Field>
          <Field id="boughtFor" label="Bought for" required error={shown('boughtFor')}>
            <AmountInput id="boughtFor" value={boughtFor} onChange={(e) => setBoughtFor(e.target.value)} invalid={!!shown('boughtFor')} />
          </Field>
          <Field id="boughtOn" label="Bought on" required error={shown('boughtOn')}>
            <input id="boughtOn" type="date" max={today} className={FIELD} value={boughtOn} onChange={(e) => setBoughtOn(e.target.value)} {...err('boughtOn')} />
          </Field>
          <Field id="priceToday" label={etf ? 'Price of a unit today' : 'Price of a gram today'} required error={shown('priceToday')}>
            <AmountInput id="priceToday" value={priceToday} onChange={(e) => { setPriceTouched(true); setPriceToday(e.target.value); }} invalid={!!shown('priceToday')} />
          </Field>
        </div>
        {goldValue !== null && (
          <div className="flex flex-wrap gap-x-8 gap-y-2 rounded-2xl bg-caution/[0.15] px-[18px] py-4 text-caution-ink" aria-live="polite">
            <div><p className="text-xs">Value today</p><p className="font-display text-[22px] font-bold tabular-nums">{rupees(goldValue)}</p></div>
            <div><p className="text-xs">At</p><p className="font-display text-[22px] font-bold tabular-nums">{rupees(num(priceToday))} / {etf ? 'unit' : 'g'}</p></div>
          </div>
        )}
      </>)}

      {kind === 'REAL_ESTATE' && (<>
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field id="name" label="Name" required error={shown('name')}>
            <input id="name" data-autofocus className={FIELD} placeholder="e.g. Flat 1502" value={name} onChange={(e) => setName(e.target.value)} {...err('name')} />
          </Field>
          <Field id="propertyType" label="Type" required>
            <select id="propertyType" className={FIELD} value={propertyType} onChange={(e) => setPropertyType(e.target.value as PropertyType)}>
              {Object.entries(PROPERTY_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field id="city" label="City" required error={shown('city')}>
            <input id="city" className={FIELD} placeholder="Pune" value={city} onChange={(e) => setCity(e.target.value)} {...err('city')} />
          </Field>
          <Field id="boughtFor" label="Bought for" required error={shown('boughtFor')}>
            <AmountInput id="boughtFor" value={boughtFor} onChange={(e) => setBoughtFor(e.target.value)} invalid={!!shown('boughtFor')} />
          </Field>
          <Field id="boughtOn" label="Bought on" required error={shown('boughtOn')}>
            <input id="boughtOn" type="date" max={today} className={FIELD} value={boughtOn} onChange={(e) => setBoughtOn(e.target.value)} {...err('boughtOn')} />
          </Field>
          <Field id="valueToday" label="Value today" required error={shown('valueToday')}>
            <AmountInput id="valueToday" value={valueToday} onChange={(e) => setValueToday(e.target.value)} invalid={!!shown('valueToday')} />
          </Field>
        </div>
        {isAdmin && ownerOptions.length > 1 ? (
          <div className="flex flex-col gap-2">
            <span id="owners-label" className="text-[13px] font-semibold text-subtle">Owners and shares</span>
            <div role="group" aria-labelledby="owners-label" className="flex flex-wrap gap-2">
              {ownerOptions.map((o) => {
                const on = coOwners.includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setCoOwners(on ? coOwners.filter((id) => id !== o.id) : [...coOwners, o.id])}
                    className={cn('h-10 rounded-full border px-4 text-sm font-semibold', on ? 'border-primary bg-primary/10 text-primary-text' : 'border-border-strong text-foreground')}
                  >{o.name}</button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">Shared equally; change the shares later from the property’s Owners.</p>
            {shown('coOwners') && <p role="alert" className="text-xs text-destructive">{shown('coOwners')}</p>}
          </div>
        ) : ownerField}
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={letOut} onChange={(e) => setLetOut(e.target.checked)} />
          <span><span className="font-medium">It’s let out</span><span className="block text-xs text-muted-foreground">Rent fills Schedule HP in the Tax Centre</span></span>
        </label>
        {letOut && (
          <Field id="rent" label="Rent a month" required error={shown('rent')} className="sm:max-w-[226px]">
            <AmountInput id="rent" value={rent} onChange={(e) => setRent(e.target.value)} invalid={!!shown('rent')} />
          </Field>
        )}
      </>)}

      {kind === 'VEHICLE' && (<>
        <div className="flex flex-col gap-1.5">
          <span id="vehicle-type-label" className="text-[13px] font-semibold text-subtle">Type</span>
          <Segmented labelledBy="vehicle-type-label" value={vehicleType} onChange={setVehicleType} options={VEHICLE_KINDS} />
        </div>
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field id="makeModel" label="Make and model" required error={shown('name')}>
            <input id="makeModel" data-autofocus className={FIELD} placeholder="e.g. Honda City" value={makeModel} onChange={(e) => setMakeModel(e.target.value)} {...err('name')} />
          </Field>
          <Field id="registration" label="Registration" optional>
            <input id="registration" className={FIELD} placeholder="MH 12 AB 1234" value={registration} onChange={(e) => setRegistration(e.target.value)} />
          </Field>
          {ownerField}
          <Field id="fuel" label="Fuel">
            <select id="fuel" className={FIELD} value={fuel} onChange={(e) => setFuel(e.target.value as FuelType | '')}>
              <option value="">Not set</option>
              {Object.entries(FUEL_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field id="boughtOn" label="Bought on" optional error={shown('boughtOn')}>
            <input id="boughtOn" type="date" max={today} className={FIELD} value={boughtOn} onChange={(e) => setBoughtOn(e.target.value)} {...err('boughtOn')} />
          </Field>
          <Field id="valueToday" label="Value today" required hint="Use the IDV from your insurance renewal" error={shown('valueToday')}>
            <AmountInput id="valueToday" value={valueToday} onChange={(e) => setValueToday(e.target.value)} invalid={!!shown('valueToday')} />
          </Field>
        </div>
      </>)}

      {kind === 'OTHER' && (<>
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field id="name" label="Name" required error={shown('name')}>
            <input id="name" data-autofocus className={FIELD} placeholder="e.g. Painting, business stake" value={name} onChange={(e) => setName(e.target.value)} {...err('name')} />
          </Field>
          {ownerField}
          <Field id="valueToday" label="Value today" required error={shown('valueToday')}>
            <AmountInput id="valueToday" value={valueToday} onChange={(e) => setValueToday(e.target.value)} invalid={!!shown('valueToday')} />
          </Field>
        </div>
        <Field id="note" label="Note" optional>
          <input id="note" className={FIELD} placeholder="Where it is, papers, who to contact" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </>)}

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
