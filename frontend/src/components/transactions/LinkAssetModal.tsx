import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { useToast } from '@/contexts/ToastContext';
import { ModalScope } from '@/hooks/useModal';
import { useSuggestedChoice } from '@/hooks/useSuggestedChoice';
import {
  fetchAssetLinkOptions, linkAsset, unlinkAsset,
  type AssetLinkOption, type LinkSuggestion,
} from '@/api/transactions';
import { ASSET_LINKS, ASSET_LINK_KINDS, assetLinkId, assetLinkOf, type AssetLinkFields, type AssetLinkKind } from '@/lib/assetLinks';
import { formatDate } from '@/lib/dateFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';

export interface LinkAssetTx extends AssetLinkFields {
  id: string;
  description: string;
  date: string;
  amount: number;
  type?: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  holdingName?: string;
}

/** A closed holding stays linkable (an old payment into a matured FD); the list says so. */
export function formatAssetOptionLabel(kind: AssetLinkKind, option: AssetLinkOption): string {
  const closed = option.closed ? (kind === 'GOLD' || kind === 'REAL_ESTATE' ? ' (sold)' : ' (matured)') : '';
  const owner = option.ownerName ? ` (${option.ownerName})` : '';
  return `${option.name}${option.detail ? ` · ${option.detail}` : ''}${closed}${owner}`;
}

/**
 * Links an expense to a holding the row's owner has: an investment, a deposit, gold or a
 * property. It only records the payment as invested; the holding's own figures stay as
 * entered.
 */
export function LinkAssetModal({
  tx,
  suggestion,
  onClose,
}: {
  tx: LinkAssetTx;
  suggestion?: LinkSuggestion | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const currentKind = assetLinkOf(tx);
  const currentId = assetLinkId(tx);
  const isEditing = currentKind !== null;
  const [kind, setKind] = useState<AssetLinkKind>(currentKind ?? 'INVESTMENT');
  const [holdingId, setHoldingId] = useState(currentId ?? '');
  const [userTouchedKind, setUserTouchedKind] = useState(false);

  const { data: options, isLoading } = useQuery({
    queryKey: ['asset-link-options', tx.id],
    queryFn: () => fetchAssetLinkOptions(tx.id),
  });
  const holdings = options?.[kind] ?? [];

  const assetSuggestion = suggestion?.asset;
  const suggestedOption = useMemo(
    () => (assetSuggestion ? { ...assetSuggestion, id: `${assetSuggestion.kind}:${assetSuggestion.id}` } : assetSuggestion),
    [assetSuggestion],
  );
  const setSuggestedChoice = useCallback((key: string) => {
    const sep = key.indexOf(':');
    setKind(key.slice(0, sep) as AssetLinkKind);
    setHoldingId(key.slice(sep + 1));
  }, []);
  const nameOf = useCallback((key: string) => {
    const sep = key.indexOf(':');
    const k = key.slice(0, sep) as AssetLinkKind;
    const id = key.slice(sep + 1);
    const opt = options?.[k]?.find((o) => o.id === id);
    return opt ? formatAssetOptionLabel(k, opt) : undefined;
  }, [options]);
  const evidenceNote = assetSuggestion?.kind === 'FIXED_DEPOSIT'
    ? "Suggested: the amount matches this fixed deposit's principal."
    : assetSuggestion?.kind === 'RECURRING_DEPOSIT'
      ? "Suggested: the amount matches this recurring deposit's monthly instalment."
      : 'Suggested: the amount matches this holding.';
  const suggestionNote = useSuggestedChoice({
    suggestion: suggestedOption,
    alternatives: suggestion?.alternatives?.asset?.map((a) => `${a.kind}:${a.id}`),
    value: holdingId ? `${kind}:${holdingId}` : '',
    setValue: setSuggestedChoice,
    nameOf,
    evidenceNote,
    settledExternally: userTouchedKind,
  });

  const isIncome = tx.type === 'INCOME';
  const onError = (title: string) => (err: any) => {
    toast({ title, description: err?.response?.data?.message ?? 'Something went wrong', variant: 'error' });
  };
  const linkMutation = useMutation({
    mutationFn: () => linkAsset(tx.id, kind, holdingId),
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({
        title: isEditing ? 'Investment link updated' : (isIncome ? 'Linked as capital returned' : 'Linked as invested'),
        variant: 'success',
      });
      onClose();
    },
    onError: onError(isIncome ? 'Could not link the transaction' : 'Could not link the payment'),
  });
  const removeMutation = useMutation({
    mutationFn: () => unlinkAsset(tx.id),
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Investment link removed', variant: 'success' });
      onClose();
    },
    onError: onError('Could not remove the link'),
  });
  const busy = linkMutation.isPending || removeMutation.isPending;
  const unchanged = kind === currentKind && holdingId === currentId;
  const label = ASSET_LINKS[kind].label.toLowerCase();

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" aria-label={isEditing ? 'Change investment link' : 'Link to an investment'} className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">{isEditing ? 'Change Investment Link' : 'Link to an Investment'}</h2>
            <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <p className="font-medium truncate">{tx.description}</p>
            <p className="text-muted-foreground">
              {formatDate(tx.date)} · <INRDisplay amount={tx.amount} />
            </p>
            {currentKind && (
              <p className="text-muted-foreground">
                Currently: {ASSET_LINKS[currentKind].label}{tx.holdingName ? ` · ${tx.holdingName}` : ''}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <Label required>Kind</Label>
            <select
              aria-label="Kind"
              value={kind}
              onChange={(e) => {
                setUserTouchedKind(true);
                setKind(e.target.value as AssetLinkKind);
                setHoldingId('');
              }}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            >
              {ASSET_LINK_KINDS.map((k) => (
                <option key={k} value={k}>{ASSET_LINKS[k].label}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <Label required>{ASSET_LINKS[kind].label}</Label>
            <select
              aria-label="Holding"
              value={holdingId}
              onChange={(e) => setHoldingId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              disabled={isLoading || holdings.length === 0}
            >
              <option value="">{isLoading ? 'Loading…' : `Select ${label}`}</option>
              {holdings.map((option) => (
                <option key={option.id} value={option.id}>{formatAssetOptionLabel(kind, option)}</option>
              ))}
            </select>
            {suggestionNote && (
              <p className="text-xs text-primary-text">{suggestionNote}</p>
            )}
            {!isLoading && holdings.length === 0 && (
              <p className="text-xs text-muted-foreground">No {label} on record for this member yet.</p>
            )}
            <p className="text-xs text-muted-foreground">
              {isIncome
                ? "Counts as capital returned, not income, and needs no category. The holding's own figures don't change."
                : "Counts as invested, not spending, and needs no category. The holding's own figures don't change."}
            </p>
          </div>

          <div className="flex justify-end gap-3">
            {isEditing && (
              <Button variant="destructive" onClick={() => removeMutation.mutate()} disabled={busy} className="mr-auto">
                {removeMutation.isPending ? 'Removing…' : 'Remove Link'}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => linkMutation.mutate()} disabled={!holdingId || unchanged || busy}>
              {linkMutation.isPending ? 'Saving…' : 'Save Link'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}
