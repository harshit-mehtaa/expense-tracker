import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Pencil, Upload, X } from 'lucide-react';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { formatTagInput, parseTagInput } from '@/lib/tags';
import { getCategoryTreeOptionLabel, toCategoryTreeOptions } from '@/lib/categoryUtils';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { keptBalanceToast } from '@/api/imports';
import { useToast } from '@/contexts/ToastContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MerchantTile } from './MerchantTile';
import { TxAmount } from './TxAmount';

/** The parts of a listed transaction the pane shows. */
export interface DetailTransaction {
  id: string;
  description: string;
  remark?: string | null;
  tags?: string[];
  amount: number;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  date: string;
  categoryId?: string;
  bankAccountName?: string;
  memberName?: string;
  createdAt?: string;
  updatedAt?: string;
  importHash?: string | null;
}

/** One "Mark as" card: what the row can become, and the dialog that does it. */
export interface MarkAsAction {
  key: string;
  title: string;
  hint: string;
  icon: ReactNode;
  tone: string;
  onSelect: () => void;
}

interface DocumentRow { id: string; fileName: string; fileSize: number; createdAt: string }

const FIELD = 'flex h-11 w-full items-center rounded-xl border border-border bg-card px-3.5 text-sm';

function dateTimeLabel(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
  });
}

function sizeLabel(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A transaction opened from the list: its category, tags and note can be changed in
 * place; amount, date and name go through the full edit dialog; "Mark as" turns it into
 * a transfer, SIP, premium or refund. Everything the row's old "…" menu did lives here.
 */
export function TransactionDetailPane({
  tx, categories, canEdit, canEditFields, markAs, linked = [], chips, subline,
  onClose, onEdit, onDelete, onDuplicate, onDocuments,
}: {
  tx: DetailTransaction;
  categories: Array<{ id: string; name: string; type: string; parentId?: string | null }>;
  /** May change this row at all (owner or admin). */
  canEdit: boolean;
  /** Not a transfer or SIP leg, whose fields are fixed by the pair. */
  canEditFields: boolean;
  markAs: MarkAsAction[];
  /** What the row is tied to: a transfer's two accounts, a SIP, a policy, a refund. */
  linked?: string[];
  chips?: ReactNode;
  subline: string;
  onClose: () => void;
  onEdit?: () => void;
  onDelete: () => void;
  onDuplicate?: () => void;
  onDocuments: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [categoryId, setCategoryId] = useState(tx.categoryId ?? '');
  const [tags, setTags] = useState(formatTagInput(tx.tags));
  const [note, setNote] = useState(tx.remark ?? '');

  // A different row, or the same row refetched after a save: start from what is stored.
  useEffect(() => {
    setCategoryId(tx.categoryId ?? '');
    setTags(formatTagInput(tx.tags));
    setNote(tx.remark ?? '');
  }, [tx.id, tx.categoryId, tx.tags, tx.remark]);

  const tagsChanged = tags !== formatTagInput(tx.tags);
  const dirty = categoryId !== (tx.categoryId ?? '') || tagsChanged || note.trim() !== (tx.remark ?? '').trim();
  const editable = canEdit && canEditFields;

  const options = useMemo(
    () => toCategoryTreeOptions(categories.filter((c) => c.type === tx.type)),
    [categories, tx.type],
  );

  const { data: documents = [] } = useQuery({
    // Same key as the documents dialog, so an upload there shows here at once.
    queryKey: ['documents', 'Transaction', tx.id],
    queryFn: () => api.get<{ data: DocumentRow[] }>('/documents', {
      params: { entityType: 'Transaction', entityId: tx.id },
    }).then((r) => r.data.data),
  });

  const save = useMutation({
    mutationFn: () => api.put(`/transactions/${tx.id}`, {
      categoryId: categoryId || null,
      remark: note.trim() || null,
      // Only when edited: an older tag may not round-trip through today's split.
      tags: tagsChanged ? parseTagInput(tags) : undefined,
      confirmLearned: true,
    }),
    onSuccess: (res) => {
      invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
      toast({ title: 'Transaction updated', variant: 'success' });
      const kept = keptBalanceToast(res.data?.data?.statementBalancesKept);
      if (kept) toast(kept);
    },
  });

  // Opening a row moves focus here: below xl the list is hidden, so focus left on the
  // row button would sit on an element that is no longer on screen.
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, [tx.id]);

  const added = tx.createdAt ? `Added ${dateTimeLabel(tx.createdAt)}${tx.importHash ? ' from a statement import' : ''}` : null;
  const changed = tx.updatedAt && tx.createdAt && new Date(tx.updatedAt).getTime() - new Date(tx.createdAt).getTime() > 60_000
    ? `Last changed ${dateTimeLabel(tx.updatedAt)}` : null;

  return (
    <section aria-labelledby="tx-detail-title" data-card="" className="min-w-0 self-start rounded-3xl border border-border bg-card p-6 md:p-7 xl:sticky xl:top-[96px]">
      <div className="flex items-start gap-3">
        <MerchantTile name={tx.description} type={tx.type} />
        <div className="min-w-0 flex-1">
          <h2 id="tx-detail-title" ref={titleRef} tabIndex={-1} className="truncate outline-none font-display text-xl font-semibold tracking-[-0.02em]">{tx.description}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{subline}</p>
        </div>
        {onEdit && canEdit && (
          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onEdit} aria-label="Edit transaction" title="Edit amount, date or name">
            <Pencil className="h-4 w-4" />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onClose} aria-label="Close details">
          <X className="h-5 w-5" />
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <p className="font-display text-[2.5rem] font-semibold leading-none tracking-[-0.04em]">
          <TxAmount amount={tx.amount} type={tx.type} />
        </p>
        {chips}
      </div>
      {linked.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm text-muted-foreground">
          {linked.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}

      <div className="mt-6 grid gap-x-3 gap-y-4 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className="text-sm font-semibold">Category</span>
          {tx.type === 'TRANSFER' ? (
            <span className={cn(FIELD, 'mt-1.5 text-muted-foreground')}>Transfer · no category</span>
          ) : (
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              disabled={!editable}
              className={cn(FIELD, 'mt-1.5 disabled:cursor-not-allowed disabled:opacity-70')}
            >
              <option value="">Needs a category</option>
              {options.map(({ category: c, depth }) => (
                <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
              ))}
            </select>
          )}
        </label>
        <div className="min-w-0">
          <span className="text-sm font-semibold">For</span>
          <span className={cn(FIELD, 'mt-1.5')}>{tx.memberName ?? '—'}</span>
        </div>
        <div className="min-w-0">
          <span className="text-sm font-semibold">Paid from</span>
          <span className={cn(FIELD, 'mt-1.5', !tx.bankAccountName && 'text-muted-foreground')}>
            {tx.bankAccountName ?? 'No account yet'}
          </span>
        </div>
        <label className="block min-w-0">
          <span className="text-sm font-semibold">Tags</span>
          <Input value={tags} onChange={(e) => setTags(e.target.value)} disabled={!editable} placeholder="diwali-gifts" className="mt-1.5 h-11 rounded-xl" />
        </label>
        <label className="block min-w-0 sm:col-span-2">
          <span className="text-sm font-semibold">Note</span>
          <Input value={note} onChange={(e) => setNote(e.target.value)} disabled={!editable} placeholder="Anything to remember about it" className="mt-1.5 h-11 rounded-xl" />
        </label>
      </div>

      {canEdit && markAs.length > 0 && (
        <div className="mt-7">
          <h3 className="eyebrow">Mark as</h3>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {markAs.map((a) => (
              <button
                key={a.key}
                type="button"
                onClick={a.onSelect}
                className="flex items-center gap-3 rounded-2xl border border-border px-3.5 py-3 text-left transition-colors hover:bg-muted"
              >
                <span aria-hidden="true" className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]', a.tone)}>{a.icon}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{a.title}</span>
                  <span className="block text-xs text-muted-foreground">{a.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-7">
        <h3 className="eyebrow">Documents</h3>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {documents.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={onDocuments}
              className="flex items-center gap-3 rounded-2xl border border-border px-3.5 py-3 text-left transition-colors hover:bg-muted"
            >
              <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/[0.08] text-primary-text">
                <FileText className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{d.fileName}</span>
                <span className="block text-xs text-muted-foreground">{sizeLabel(d.fileSize)} · added {dateTimeLabel(d.createdAt)}</span>
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={onDocuments}
            className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-border-strong bg-muted/50 px-3.5 py-3 text-sm font-semibold transition-colors hover:bg-muted"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {canEdit ? 'Add receipt or warranty' : 'View documents'}
          </button>
        </div>
      </div>

      {(added || changed) && (
        <div className="mt-7">
          <h3 className="eyebrow">History</h3>
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {added && <li>{added}</li>}
            {changed && <li>{changed}</li>}
          </ul>
        </div>
      )}

      {canEdit && (
        <div className="mt-7 flex flex-wrap items-center gap-2.5 border-t border-border pt-5">
          <Button variant="outline" className="h-11 text-danger-ink hover:text-danger-ink" onClick={onDelete}>Delete</Button>
          <div className="ml-auto flex gap-2.5">
            {onDuplicate && <Button variant="outline" className="h-11" onClick={onDuplicate}>Duplicate</Button>}
            {editable && (
              <Button className="h-11" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
                {save.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
