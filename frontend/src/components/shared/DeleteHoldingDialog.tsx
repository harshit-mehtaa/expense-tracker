import { useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@/components/shared/Dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/contexts/ToastContext';
import { fetchAssetLinkCount } from '@/api/transactions';
import type { AssetLinkKind } from '@/lib/assetLinks';

interface Pending { id: string; name: string; count: number }

/**
 * Deleting a holding that payments are linked to: the payments stay, but they count as
 * spending again (the link goes with the holding). The delete asks first in that case,
 * and only then; a holding with no linked payments is deleted straight away, as before.
 *
 * `request(id, name)` starts a delete; render `dialog` once in the page.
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
    let count: number;
    try {
      count = await fetchAssetLinkCount(kind, id);
    } catch (err: any) {
      toast({ title: 'Could not check linked payments', description: err?.response?.data?.message ?? 'Try again', variant: 'error' });
      return;
    } finally {
      checking.current = false;
    }
    if (count === 0) remove(id);
    else setPending({ id, name, count });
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
      <p className="text-sm">
        {pending.count === 1 ? '1 linked payment' : `${pending.count.toLocaleString('en-IN')} linked payments`} will
        count as spending again. The payments themselves are kept.
      </p>
    </Dialog>
  );
  return { request, dialog };
}
