import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { useToast } from '@/contexts/ToastContext';
import { ModalScope } from '@/hooks/useModal';
import { linkAdvanceTax, unlinkAdvanceTax } from '@/api/transactions';
import { formatDate } from '@/lib/dateFormat';
import { getFYFromDate, listFYOptions } from '@/lib/financialYear';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';

export interface LinkAdvanceTaxTx {
  id: string;
  description: string;
  date: string;
  amount: number;
  advanceTaxFy?: string | null;
}

/**
 * Tags an outgoing expense as an advance tax payment for an Indian financial year
 * ("YYYY-YY"). Defaults to the transaction's IST financial year, stays an expense
 * with an optional category, and feeds Home's FY timeline and Tax Centre automatically.
 */
export function LinkAdvanceTaxModal({
  tx,
  onClose,
}: {
  tx: LinkAdvanceTaxTx;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const currentFy = tx.advanceTaxFy ?? null;
  const isEditing = currentFy !== null;
  const defaultFy = useMemo(() => currentFy ?? getFYFromDate(new Date(tx.date)), [currentFy, tx.date]);
  const [fy, setFy] = useState(defaultFy);
  const [errorText, setErrorText] = useState<string | null>(null);

  const fyOptions = useMemo(() => {
    const set = new Set<string>([...listFYOptions(5), defaultFy]);
    if (currentFy) set.add(currentFy);
    return [...set].sort().reverse();
  }, [defaultFy, currentFy]);

  const onError = (title: string) => (err: any) => {
    const msg = err?.response?.data?.message ?? 'Something went wrong';
    setErrorText(msg);
    toast({ title, description: msg, variant: 'error' });
  };

  const linkMutation = useMutation({
    mutationFn: (selectedFy: string) => linkAdvanceTax(tx.id, selectedFy),
    onSuccess: (_data, selectedFy) => {
      invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
      toast({ title: isEditing ? 'Advance tax FY updated' : `Marked as FY ${selectedFy} advance tax`, variant: 'success' });
      onClose();
    },
    onError: onError('Could not link as advance tax'),
  });

  const removeMutation = useMutation({
    mutationFn: () => unlinkAdvanceTax(tx.id),
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
      toast({ title: 'Advance tax link removed', variant: 'success' });
      onClose();
    },
    onError: onError('Could not remove advance tax link'),
  });

  const busy = linkMutation.isPending || removeMutation.isPending;
  const unchanged = fy === currentFy;

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isEditing ? 'Change advance tax financial year' : 'Mark as advance tax'}
          className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">{isEditing ? 'Change Advance Tax FY' : 'Mark as Advance Tax'}</h2>
            <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <p className="font-medium truncate">{tx.description}</p>
            <p className="text-muted-foreground">
              {formatDate(tx.date)} · <INRDisplay amount={tx.amount} />
            </p>
            {currentFy && (
              <p className="text-muted-foreground">Currently: Advance tax · FY {currentFy}</p>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="advance-tax-fy" required>Financial year</Label>
            <select
              id="advance-tax-fy"
              aria-label="Financial year"
              value={fy}
              disabled={busy}
              onChange={(e) => { setFy(e.target.value); setErrorText(null); }}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            >
              {fyOptions.map((option) => (
                <option key={option} value={option}>FY {option}</option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              Counts toward advance tax paid on Home and the Tax Centre (taking the higher of linked transactions and any manual profile total so nothing is double-counted). Category is optional.
            </p>
          </div>

          {errorText && (
            <p role="alert" className="text-sm text-danger-ink">{errorText}</p>
          )}

          <div className="flex justify-end gap-3">
            {isEditing && (
              <Button variant="destructive" onClick={() => removeMutation.mutate()} disabled={busy} className="mr-auto">
                {removeMutation.isPending ? 'Removing…' : 'Remove Link'}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => linkMutation.mutate(fy)} disabled={!fy || unchanged || busy}>
              {linkMutation.isPending ? 'Saving…' : 'Save Link'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}
