import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IMPORT_HISTORY_KEY, keptBalanceToast, undoImport, type UndoImportResult } from '@/api/imports';
import { useToast } from '@/contexts/ToastContext';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';

/**
 * Undo a whole statement import, after an inline confirmation that says exactly what
 * goes: every row from the import that is still there, edited or not, and its effect on
 * balances. A refusal (a refund is linked, already undone) is shown by the api toast.
 */
export function UndoImportButton({ importId, rowCount, onUndone }: {
  importId: string;
  /** Rows undo would remove, for the confirmation text. */
  rowCount: number;
  onUndone?: (result: UndoImportResult) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const mutation = useMutation({
    mutationFn: () => undoImport(importId),
    onSuccess: (result) => {
      // Also refreshes the import history (its "Undone" status).
      invalidateTransactionMutationCaches(qc);
      setConfirming(false);
      // A balance set from a statement is not reversed: say so, wherever undo was used.
      const kept = keptBalanceToast(result.statementBalancesKept);
      if (kept) toast(kept);
      onUndone?.(result);
    },
    // A refusal can mean the history was stale (already undone elsewhere, rows deleted
    // since): refetch it so the list stops offering an undo that cannot work.
    onError: () => {
      qc.invalidateQueries({ queryKey: IMPORT_HISTORY_KEY });
    },
  });

  if (!confirming) {
    return (
      <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
        <Undo2 className="h-4 w-4 mr-2" aria-hidden="true" />
        Undo import
      </Button>
    );
  }

  const rows = `${rowCount} transaction${rowCount === 1 ? '' : 's'}`;
  return (
    <div role="group" aria-label="Confirm undo import" className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-xs">
        This removes the {rows} from this import, including any you have edited since, and reverses their
        effect on account balances. An account whose balance you set from a statement keeps that figure: its
        opening balance is adjusted instead. You can import the statement again afterwards. A later import that
        skipped rows as duplicates of these will not bring them back: import that statement again too.
      </p>
      <div className="flex gap-2">
        <Button variant="destructive" size="sm" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Undoing…' : `Remove ${rows}`}
        </Button>
        <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={() => setConfirming(false)}>
          Keep them
        </Button>
      </div>
    </div>
  );
}
