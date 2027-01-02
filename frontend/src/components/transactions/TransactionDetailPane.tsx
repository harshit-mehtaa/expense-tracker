import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Pencil, Upload } from 'lucide-react';
import { fetchPayeeHistory } from '@/api/transactions';
import { Amount } from '@/components/home/homeParts';
import { SlideOver } from '@/components/shared/SlideOver';
import { formatDate } from '@/lib/dateFormat';
import { MAX_DOCUMENT_BYTES } from '@/lib/uploadLimits';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { formatTagInput, parseTagInput } from '@/lib/tags';
import { getCategoryTreeOptionLabel, toCategoryTreeOptions } from '@/lib/categoryUtils';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { assetLinkOf, type AssetLinkFields } from '@/lib/assetLinks';
import { keptBalanceToast } from '@/api/imports';
import { useToast } from '@/contexts/ToastContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MerchantTile } from './MerchantTile';
import { TxAmount } from './TxAmount';

/** The parts of a listed transaction the pane shows. */
export interface DetailTransaction extends AssetLinkFields {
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
  transferPairId?: string | null;
  /** A loan EMI, premium, or advance tax debit is labelled by what it pays, so its category is optional. */
  loanId?: string | null;
  insurancePolicyId?: string | null;
  advanceTaxFy?: string | null;
}

/** One "Mark as" card: what the row can become, and the dialog that does it. */
export interface MarkAsAction {
  key: string;
  title: string;
  hint: string;
  icon: ReactNode;
  tone: string;
  disabled?: boolean;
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
 * A transaction opened from the list, in a panel that slides in from the right: its
 * category, tags and note can be changed in place; amount, date and name go through the
 * full edit dialog; "Mark as" turns it into a transfer, SIP, premium or refund. Below
 * that, what the same owner has paid this merchant (GET /transactions/:id/payee-history).
 */
export function TransactionDetailPane({
  tx, categories, canEdit, canEditFields, markAs, linked = [], chips, sub, subline,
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
  /** Under the title: "Groceries, 13/12/2026". */
  sub: string;
  /** Under the amount: the account and how it was paid. */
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
  const isTransfer = tx.type === 'TRANSFER' || !!tx.transferPairId;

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

  const { data: history } = useQuery({
    // Under 'transactions' so a recategorised or deleted row refreshes it.
    queryKey: ['transactions', 'payee-history', tx.id],
    queryFn: () => fetchPayeeHistory(tx.id),
    enabled: !isTransfer,
  });

  const added = tx.createdAt ? `Added ${dateTimeLabel(tx.createdAt)}${tx.importHash ? ' from a statement import' : ''}` : null;
  const changed = tx.updatedAt && tx.createdAt && new Date(tx.updatedAt).getTime() - new Date(tx.createdAt).getTime() > 60_000
    ? `Last changed ${dateTimeLabel(tx.updatedAt)}` : null;
  const signedPast = (v: number) => (tx.type === 'INCOME' ? v : -v);
  const maxMonth = Math.max(...(history?.last6Months.map((m) => m.total) ?? []), 1);

  return (
    <SlideOver
      title={tx.description}
      sub={sub}
      onClose={onClose}
      footer={canEdit ? (
        <>
          <Button variant="outline" className="h-11 text-danger-ink hover:text-danger-ink" onClick={onDelete}>Delete</Button>
          {onDuplicate && <Button variant="outline" className="h-11" onClick={onDuplicate}>Duplicate</Button>}
          {editable && (
            <Button className="h-11" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
              {save.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          )}
        </>
      ) : undefined}
    >
      <div className="flex items-start gap-4">
        <MerchantTile
          name={tx.description}
          type={tx.type}
          categoryName={categories.find((c) => c.id === tx.categoryId)?.name}
        />
        <div className="min-w-0 flex-1">
          <p className="font-display text-[30px] font-semibold leading-none tracking-[-0.02em]">
            <TxAmount amount={tx.amount} type={tx.type} transfer={isTransfer} />
          </p>
          <p className="mt-2 text-[13.5px] text-muted-foreground">{subline}</p>
          {tx.memberName && <p className="mt-1 text-[13.5px]">{tx.memberName}</p>}
        </div>
        {onEdit && canEdit && (
          <Button variant="ghost" size="icon" className="h-10 w-10" onClick={onEdit} aria-label="Edit transaction" title="Edit amount, date or name">
            <Pencil className="h-4 w-4" />
          </Button>
        )}
      </div>
      {chips && <div className="mt-3 flex flex-wrap items-center gap-2">{chips}</div>}
      {linked.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm text-muted-foreground">
          {linked.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}

      {history?.merchant && (
        <dl aria-label={`At ${history.merchant}`} className="mt-5 grid grid-cols-3 gap-3 rounded-2xl bg-muted p-4">
          <Stat label="This FY"><Amount v={history.thisFY} short /></Stat>
          <Stat label="Last 6 months"><Amount v={history.last6Months.reduce((a, m) => a + m.total, 0)} short /></Stat>
          <Stat label="Months seen">{history.monthsSeen} of 12</Stat>
        </dl>
      )}

      {canEdit && markAs.length > 0 && (
        <div className="mt-6">
          <h3 className="text-[13px] font-semibold">Mark as</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {markAs.map((a) => (
              <button
                key={a.key}
                type="button"
                disabled={a.disabled}
                onClick={a.onSelect}
                title={a.hint}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-[13.5px] font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 sm:h-9"
              >
                <span aria-hidden="true" className={cn('flex h-6 w-6 items-center justify-center rounded-full [&>svg]:h-3.5 [&>svg]:w-3.5', a.tone)}>{a.icon}</span>
                {a.title}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[12.5px] text-muted-foreground">Transfers, SIPs, premiums and EMIs stay out of your spending envelopes.</p>
        </div>
      )}

      <div className="mt-6 grid gap-x-3 gap-y-4 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className="text-[13px] font-semibold">Category</span>
          {isTransfer ? (
            <span className={cn(FIELD, 'mt-1.5 text-muted-foreground')}>Transfer · no category</span>
          ) : assetLinkOf(tx) && !tx.categoryId ? (
            // Invested or capital returned: never reaches a budget or income total, so no category.
            <span className={cn(FIELD, 'mt-1.5 text-muted-foreground')}>
              {tx.type === 'INCOME' ? 'Capital returned · no category' : 'Invested · no category'}
            </span>
          ) : (
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              disabled={!editable}
              className={cn(FIELD, 'mt-1.5 disabled:cursor-not-allowed disabled:opacity-70')}
            >
              {/* A loan EMI, premium, or advance tax debit is labelled by what it pays: a category is optional. */}
              <option value="">{tx.loanId || tx.insurancePolicyId || tx.advanceTaxFy ? 'No category (optional)' : 'Needs a category'}</option>
              {options.map(({ category: c, depth }) => (
                <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
              ))}
            </select>
          )}
        </label>
        <label className="block min-w-0">
          <span className="text-[13px] font-semibold">Tags</span>
          <Input value={tags} onChange={(e) => setTags(e.target.value)} disabled={!editable} placeholder="diwali-gifts" className="mt-1.5 h-11 rounded-xl" />
        </label>
        <label className="block min-w-0 sm:col-span-2">
          <span className="text-[13px] font-semibold">Note</span>
          <Input value={note} onChange={(e) => setNote(e.target.value)} disabled={!editable} placeholder="Add a note for the family" className="mt-1.5 h-11 rounded-xl" />
        </label>
      </div>

      <div className="mt-6">
        <h3 className="text-[13px] font-semibold">Receipt</h3>
        <ul className="mt-2 space-y-2">
          {documents.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                onClick={onDocuments}
                className="flex w-full items-center gap-3 rounded-2xl border border-border p-3 text-left transition-colors hover:bg-muted"
              >
                <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/[0.08] text-primary-text">
                  <FileText className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{d.fileName}</span>
                  <span className="block text-xs text-muted-foreground">{sizeLabel(d.fileSize)}, added {dateTimeLabel(d.createdAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onDocuments}
          className="mt-2 flex w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-border px-4 py-6 text-center transition-colors hover:bg-muted"
        >
          <Upload className="h-[22px] w-[22px] text-muted-foreground" aria-hidden="true" />
          <span className="text-[14px] font-medium">{canEdit ? (documents.length ? 'Add another receipt' : 'Attach a receipt') : 'View documents'}</span>
          {canEdit && <span className="text-[12.5px] text-muted-foreground">Photo or PDF, up to {MAX_DOCUMENT_BYTES / (1024 * 1024)} MB</span>}
        </button>
      </div>

      {history?.merchant && (
        <div className="mt-6">
          <h3 className="text-[13px] font-semibold">History at {history.merchant}</h3>
          <div className="mt-3 flex h-[96px] items-end gap-2" aria-hidden="true">
            {history.last6Months.map((m, i) => (
              <div key={m.month} className="flex h-full flex-1 flex-col justify-end">
                <div
                  className={cn('rounded-t-[4px]', i === history.last6Months.length - 1 ? 'bg-primary' : 'bg-primary/35')}
                  style={{ height: `${m.total > 0 ? Math.max((m.total / maxMonth) * 100, 4) : 0}%` }}
                />
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-2 text-[11.5px] text-muted-foreground" aria-hidden="true">
            {history.last6Months.map((m) => <span key={m.month} className="flex-1 text-center">{shortMonth(m.month)}</span>)}
          </div>
          {history.recent.length > 0 && (
            <ul aria-label={`Recent at ${history.merchant}`} className="mt-3 divide-y divide-border text-[14px]">
              {history.recent.map((r) => (
                <li key={r.id} className="flex justify-between gap-3 py-2.5">
                  <span className="tabular-nums text-muted-foreground">{formatDate(r.date)}</span>
                  <Amount v={signedPast(r.amount)} tone="auto" signed />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {(added || changed) && (
        <div className="mt-6">
          <h3 className="text-[13px] font-semibold">Changes</h3>
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {added && <li>{added}</li>}
            {changed && <li>{changed}</li>}
          </ul>
        </div>
      )}
    </SlideOver>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate font-display text-[18px] font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

/** "Jul" for "2026-07". */
function shortMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
}
