import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toDateInputValue } from '@/lib/dateFormat';

export interface SaleOption {
  /** Unique across kinds, e.g. "gold:<id>" — one dialog can list property, gold and vehicles. */
  key: string;
  label: string;
  /** The price the field starts at: today's value of the thing being sold. */
  suggestedPrice: number;
}

/**
 * The header's "Record a sale". A sale is recorded against one thing, so the dialog asks
 * which (skipped when it is opened from a row and there is only that one), then the price
 * and date. It never deletes: the record stays with its purchase details and stops
 * counting toward net worth.
 */
export function RecordSaleDialog({ options, initialKey, isPending, onConfirm, onClose }: {
  options: SaleOption[];
  initialKey?: string;
  isPending: boolean;
  onConfirm: (key: string, salePrice: number, date: string) => void;
  onClose: () => void;
}) {
  const [key, setKey] = useState(initialKey ?? options[0]?.key ?? '');
  const selected = options.find((o) => o.key === key);
  const [price, setPrice] = useState(selected ? String(Math.round(selected.suggestedPrice)) : '');
  const [date, setDate] = useState(toDateInputValue(new Date()));

  // Picking another item resets the price to that item's value, not the last one's.
  useEffect(() => {
    if (selected) setPrice(String(Math.round(selected.suggestedPrice)));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const amount = Number(price);
  const canSave = !!selected && price !== '' && amount > 0 && !isPending;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <div role="dialog" aria-modal="true" aria-labelledby="record-sale-title" className="max-h-[90vh] w-full max-w-sm space-y-4 overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-popover">
        <h2 id="record-sale-title" className="text-lg font-semibold">
          {options.length === 1 && selected ? `Record sale — ${selected.label}` : 'Record a sale'}
        </h2>
        <p className="text-xs text-muted-foreground">
          This stays on the record, with what you paid and when. It stops counting toward
          net worth from the sale date.
        </p>
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing here is still owned, so there is nothing to sell.</p>
        ) : (
          <>
            {options.length > 1 && (
              <div className="space-y-1">
                <Label htmlFor="sale-item">What did you sell?</Label>
                <select
                  id="sale-item"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                >
                  {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="sale-price">Sale price (₹)</Label>
              <Input id="sale-price" type="number" step="1" value={price} onChange={(e) => setPrice(e.target.value)} autoFocus />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sale-date">Sale date</Label>
              <Input id="sale-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {options.length > 0 && (
            <Button onClick={() => onConfirm(key, amount, date)} disabled={!canSave}>
              {isPending ? 'Recording…' : 'Confirm sale'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
