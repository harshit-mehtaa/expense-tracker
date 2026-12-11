import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import { formatINRWhole, unmasked } from '@/lib/indianFormat';
import { formatDate, toDateInputValue } from '@/lib/dateFormat';
import type { GoldHolding, RealEstateProperty } from '@/api/investments';

export interface SaleOption {
  /** Unique across kinds, e.g. "gold:<id>": one dialog can list property, gold and vehicles. */
  key: string;
  label: string;
  /** Shown after the label in the picker, e.g. "Papa · 40 g". */
  detail?: string;
  /** The amount the field starts at: today's value of the thing being sold. */
  suggestedPrice: number;
  /**
   * What it cost and when, for the trackers that know it (gold and property). It drives
   * the Paid / Gain / Held for preview. `longTermAfterDays` must match LONG_TERM_DAYS in
   * backend/src/services/capitalGainsService.ts, which decides the term in Tax.
   */
  cost?: { paid: number; boughtOn: string; longTermAfterDays: number };
}

/** Days held before a sale counts as long term. Must match LONG_TERM_DAYS in backend/src/services/capitalGainsService.ts. */
export const LONG_TERM_AFTER_DAYS = { GOLD: 1095, PROPERTY: 730 } as const;

/** "152.8 g" for gold by weight, "82 units" for an ETF. */
export function goldQuantityLabel(h: Pick<GoldHolding, 'type' | 'quantityGrams'>): string {
  const n = Number(h.quantityGrams.toFixed(3));
  if (h.type === 'GOLD_ETF') return `${n.toLocaleString('en-IN')} unit${n === 1 ? '' : 's'}`;
  return `${n.toLocaleString('en-IN')} g`;
}

/** A gold holding as a sale pick: the whole holding, at what it cost. */
export function goldSaleOption(h: GoldHolding, o: { key: string; label: string; owner?: string; value: number }): SaleOption {
  return {
    key: o.key,
    label: o.label,
    detail: [o.owner, goldQuantityLabel(h)].filter(Boolean).join(' · '),
    suggestedPrice: o.value,
    cost: { paid: h.quantityGrams * h.purchasePricePerGram, boughtOn: h.purchaseDate, longTermAfterDays: LONG_TERM_AFTER_DAYS.GOLD },
  };
}

/** A property as a sale pick. A sale is of the whole property, so it is the whole price. */
export function propertySaleOption(p: RealEstateProperty, key: string): SaleOption {
  return {
    key,
    label: p.propertyName,
    detail: p.location || undefined,
    suggestedPrice: p.currentValue,
    cost: { paid: p.purchasePrice, boughtOn: p.purchaseDate, longTermAfterDays: LONG_TERM_AFTER_DAYS.PROPERTY },
  };
}

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const rupees = (n: number) => `₹${formatINRWhole(n)}`;
// An input holds the real figure even while Hide amounts is on, so this one is unmasked.
const startAt = (n: number) => unmasked.formatINRWhole(n);
const DAY = 24 * 60 * 60 * 1000;

/** "7 years", "9 months", "under a month": whole calendar months between the two dates. */
function heldFor(from: string, to: string) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const months = (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
  if (months >= 12) {
    const years = Math.floor(months / 12);
    return `${years} year${years === 1 ? '' : 's'}`;
  }
  if (months >= 1) return `${months} month${months === 1 ? '' : 's'}`;
  return 'under a month';
}

/**
 * Records a sale against one thing. The dialog only gathers the pick, the amount and the
 * date; the page owns the request, because each tracker sells through its own endpoint.
 * It never deletes: the record stays with its purchase details and stops counting toward
 * net worth from the sale date.
 */
export function RecordSaleDialog({ options, initialKey, isPending, onConfirm, onClose }: {
  options: SaleOption[];
  initialKey?: string;
  isPending: boolean;
  onConfirm: (key: string, salePrice: number, date: string) => void;
  onClose: () => void;
}) {
  const today = toDateInputValue(new Date());
  const [key, setKey] = useState(initialKey ?? options[0]?.key ?? '');
  const selected = options.find((o) => o.key === key);
  const [price, setPrice] = useState(selected ? startAt(selected.suggestedPrice) : '');
  const [date, setDate] = useState(today);
  const [submitted, setSubmitted] = useState(false);

  // Picking another thing starts the amount at that thing's value, not the last one's.
  const pick = (next: string) => {
    setKey(next);
    const o = options.find((x) => x.key === next);
    if (o) setPrice(startAt(o.suggestedPrice));
  };

  const amount = num(price);
  const boughtOn = selected?.cost ? toDateInputValue(selected.cost.boughtOn) : '';

  const errors: Record<string, string> = {};
  if (!(amount > 0)) errors.amount = 'Enter the sale amount';
  if (!date) errors.date = 'Pick the sale date';
  else if (date > today) errors.date = 'Pick today or earlier';
  else if (boughtOn && date < boughtOn) errors.date = `It was bought on ${formatDate(boughtOn)}`;
  // A date before the purchase is plainly wrong, so it shows as soon as it is typed.
  const shown = (k: string) => (submitted || (k === 'date' && boughtOn && date && date < boughtOn) ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `sale-${k}-error` } : {});

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (selected && Object.keys(errors).length === 0) onConfirm(key, amount, date);
  };

  const cost = selected?.cost;
  const validDate = !!date && !errors.date;
  const gain = cost && amount > 0 ? amount - cost.paid : undefined;
  const term = cost && validDate
    ? Math.floor((Date.parse(date) - Date.parse(boughtOn)) / DAY) >= cost.longTermAfterDays ? 'long term' : 'short term'
    : undefined;

  return (
    <Dialog
      title="Record a sale"
      subtitle="Works for gold, property, vehicles and anything else you own"
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        {options.length > 0 && (
          <Button type="submit" disabled={isPending}>{isPending ? 'Recording…' : 'Record sale'}</Button>
        )}
      </>}
    >
      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing here is still owned, so there is nothing to sell.</p>
      ) : (
        <>
          <Field id="sale-item" label="What did you sell?" required>
            <select id="sale-item" className={FIELD} value={key} onChange={(e) => pick(e.target.value)}>
              {options.map((o) => (
                <option key={o.key} value={o.key}>{o.detail ? `${o.label} · ${o.detail}` : o.label}</option>
              ))}
            </select>
          </Field>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field id="sale-date" label="Sale date" required error={shown('date')}>
              <input id="sale-date" type="date" max={today} min={boughtOn || undefined} className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} {...err('date')} />
            </Field>
            <Field id="sale-amount" label="Sale amount" required error={shown('amount')}>
              <AmountInput id="sale-amount" value={price} onChange={(e) => setPrice(e.target.value)} invalid={!!shown('amount')} {...err('amount')} />
            </Field>
          </div>

          {cost && (
            <div role="status" aria-label="What the sale makes" className="flex flex-wrap gap-x-10 gap-y-3 rounded-xl bg-success/[0.12] px-4 py-3.5">
              <div>
                <p className="text-xs text-subtle">Paid</p>
                <p className="font-display text-xl font-semibold text-success-ink tabular-nums">{rupees(cost.paid)}</p>
              </div>
              <div>
                <p className="text-xs text-subtle">{gain !== undefined && gain < 0 ? 'Loss' : 'Gain'}</p>
                <p className="font-display text-xl font-semibold text-success-ink tabular-nums">{gain === undefined ? '—' : rupees(Math.abs(gain))}</p>
              </div>
              <div>
                <p className="text-xs text-subtle">Held for</p>
                <p className="font-display text-xl font-semibold text-success-ink">{term ? `${heldFor(boughtOn, date)} · ${term}` : '—'}</p>
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            It stays on the record with what you paid, and stops counting toward net worth from the sale date.
          </p>
        </>
      )}
    </Dialog>
  );
}
