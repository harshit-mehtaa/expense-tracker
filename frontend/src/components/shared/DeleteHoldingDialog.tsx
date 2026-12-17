import { useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@/components/shared/Dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/contexts/ToastContext';
import { fetchAssetLinkCount } from '@/api/transactions';
import type { AssetLinkKind } from '@/lib/assetLinks';

interface Pending { id: string; name: string; count: number; recurringRuleCount: number }

/**
 * Deleting a holding that payments or recurring rules are linked to: the payments stay
 * (counting as spending again) and the recurring rules lose their link. The delete asks
 * first in that case, and only then; a holding with neither is deleted straight away.
 *
 * `request(id, name)` starts a delete; render `dialog` once in the page.
 * Cache invalidation (`['recurring-rules']`, `['transactions']`, `['dashboard']`) lives
 * inside each caller's delete mutation `onSuccess` so it only runs after DELETE commits.
 */
export function useHoldingDelete(kind: AssetLinkKind, remove: (id: string) => void): {
  request: (id: string, name: string) => Promise<void>;
  dialog: ReactNode;
} {
  const { toast } = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  // A second click while the count is on its way would delete twice: it is ignored.
  const checking = useRef(false);

  const request = async (id: string, name: string) => {
    if (checking.current) return;
    checking.current = true;
    let counts: { count: number; recurringRuleCount: number };
    try {
      counts = await fetchAssetLinkCount(kind, id);
    } catch (err: any) {
      toast({ title: 'Could not check linked payments and rules', description: err?.response?.data?.message ?? 'Try again', variant: 'error' });
      return;
    } finally {
      checking.current = false;
    }
    if (counts.count === 0 && counts.recurringRuleCount === 0) remove(id);
    else setPending({ id, name, count: counts.count, recurringRuleCount: counts.recurringRuleCount });
  };

  const close = () => setPending(null);
  const dialog = pending && (
    <Dialog
      title={`Delete ${pending.name}?`}
      size="md"
      onClose={close}
      footer={<>
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button variant="destructive" onClick={() => { remove(pending.id); close(); }}>Delete</Button>
      </>}
    >
      <div className="space-y-2 text-sm">
        {pending.count > 0 && (
          <p>
            {pending.count === 1 ? '1 linked transaction' : `${pending.count.toLocaleString('en-IN')} linked transactions`} will
            count as spending or income again. The transactions themselves are kept.
          </p>
        )}
        {pending.recurringRuleCount > 0 && (
          <p>
            {pending.recurringRuleCount === 1
              ? '1 recurring rule'
              : `${pending.recurringRuleCount.toLocaleString('en-IN')} recurring rules`}{' '}
            will be unlinked from this holding. Future runs will count as spending unless you update or delete them.
          </p>
        )}
      </div>
    </Dialog>
  );
  return { request, dialog };
}
