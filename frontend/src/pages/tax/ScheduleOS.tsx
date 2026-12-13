import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { taxApi } from '@/api/tax';
import type { OtherSourceType, OtherIncomeSummary } from '@/types/tax';
import { formatINR } from '@/lib/indianFormat';

const formatCurrency = formatINR;

const SOURCE_LABELS: Record<OtherSourceType, string> = {
  FD_INTEREST: 'FD Interest',
  RD_INTEREST: 'RD Interest',
  SAVINGS_INTEREST: 'Savings Account Interest',
  DIVIDEND: 'Dividend',
  GIFT: 'Gift',
  FOREIGN_DIVIDEND: 'Foreign Dividend',
  OTHER: 'Other',
};

const entrySchema = z.object({
  fyYear: z.string(),
  sourceType: z.enum(['FD_INTEREST', 'RD_INTEREST', 'SAVINGS_INTEREST', 'DIVIDEND', 'GIFT', 'FOREIGN_DIVIDEND', 'OTHER']),
  description: z.string().min(1, 'Required'),
  amount: z.coerce.number<number>().positive('Must be positive'),
  tdsDeducted: z.coerce.number<number>().min(0).optional().or(z.literal('')),
  notes: z.string().optional(),
});

type EntryForm = z.infer<typeof entrySchema>;

interface Props {
  fy: string;
  viewUserId?: string;
}

export default function ScheduleOS({ fy, viewUserId }: Props) {
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const { data: entries = [] } = useQuery({
    queryKey: ['os-entries', fy, viewUserId],
    queryFn: () => taxApi.listOtherIncome(fy, viewUserId),
  });

  const { data: summary } = useQuery({
    queryKey: ['os-summary', fy, viewUserId],
    queryFn: () => taxApi.getOtherIncomeSummary(fy, viewUserId),
  });

  const { register, handleSubmit, reset, watch, formState: { errors } } = useForm<EntryForm>({
    resolver: zodResolver(entrySchema),
    defaultValues: { fyYear: fy },
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['os-entries', fy, viewUserId] });
    qc.invalidateQueries({ queryKey: ['os-summary', fy, viewUserId] });
    qc.invalidateQueries({ queryKey: ['itr2-summary', fy, viewUserId] });
  };

  const createMutation = useMutation({
    mutationFn: (data: object) => taxApi.createOtherIncome(data, viewUserId),
    onSuccess: () => { invalidate(); setShowForm(false); reset(); },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: object }) => taxApi.updateOtherIncome(id, data),
    onSuccess: () => { invalidate(); setShowForm(false); setEditId(null); reset(); },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => taxApi.deleteOtherIncome(id),
    onSuccess: invalidate,
  });

  const onSubmit = (data: EntryForm) => {
    const payload = {
      ...data,
      tdsDeducted: data.tdsDeducted === '' ? undefined : data.tdsDeducted,
    };
    if (editId) {
      updateMutation.mutate({ id: editId, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const sourceType = watch('sourceType');

  const startEdit = (entry: any) => {
    setEditId(entry.id);
    setShowForm(true);
    reset({
      fyYear: entry.fyYear,
      sourceType: entry.sourceType,
      description: entry.description,
      amount: entry.amount,
      tdsDeducted: entry.tdsDeducted ?? '',
      notes: entry.notes ?? '',
    });
  };

  return (
    <div className="space-y-6">
      {/* Summary */}
      {summary && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {(Object.entries(summary.breakdown) as [keyof OtherIncomeSummary['breakdown'], number][]).map(([key, val]) => (
              val > 0 && (
                <div key={key} className="bg-white border rounded-lg p-4">
                  <p className="text-xs text-muted-foreground">{SOURCE_LABELS[key as OtherSourceType] ?? key}</p>
                  <p className="text-lg font-semibold text-foreground mt-1">{formatCurrency(val)}</p>
                </div>
              )
            ))}
            {summary.foreignDividend > 0 && (
              <div className="bg-white border rounded-lg p-4">
                <p className="text-xs text-muted-foreground">Foreign Dividend</p>
                <p className="text-lg font-semibold text-foreground mt-1">{formatCurrency(summary.foreignDividend)}</p>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white border rounded-lg p-4">
              <p className="text-xs text-muted-foreground">Gross Total</p>
              <p className="text-lg font-semibold text-foreground mt-1">{formatCurrency(summary.grossTotal)}</p>
            </div>
            {summary.deduction80TTA > 0 && (
              <div className="bg-success/[0.08] border border-success/25 rounded-lg p-4">
                <p className="text-xs text-muted-foreground">Deduction 80TTA</p>
                <p className="text-xs text-faint">Savings interest up to ₹10K</p>
                <p className="text-lg font-semibold text-success-ink mt-1">−{formatCurrency(summary.deduction80TTA)}</p>
              </div>
            )}
            <div className="bg-info/[0.08] border border-info/25 rounded-lg p-4">
              <p className="text-xs text-muted-foreground">Taxable Total</p>
              <p className="text-lg font-semibold text-info-ink mt-1">{formatCurrency(summary.taxableTotal)}</p>
            </div>
            {summary.totalTdsDeducted > 0 && (
              <div className="bg-white border rounded-lg p-4">
                <p className="text-xs text-muted-foreground">TDS Deducted (Domestic)</p>
                <p className="text-lg font-semibold text-subtle mt-1">{formatCurrency(summary.totalTdsDeducted)}</p>
              </div>
            )}
          </div>
          {summary.totalForeignWithholdingTax > 0 && (
            <div className="bg-caution/[0.08] border border-caution/25 rounded-lg p-4 text-sm">
              <p className="font-medium text-caution-ink">DTAA Credit Note</p>
              <p className="text-caution-ink mt-1">
                Foreign withholding tax paid: <strong>{formatCurrency(summary.totalForeignWithholdingTax)}</strong>.
                You may claim DTAA relief on foreign dividend income. Report this in Schedule FSI / Schedule TR in ITR-2 to avoid double taxation. This system does not compute the credit — consult a CA or your ITR filing software.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Add button */}
      <div className="flex justify-between items-center">
        <h3 className="font-medium text-subtle">Income from Other Sources</h3>
        <button
          onClick={() => { setShowForm(!showForm); setEditId(null); reset({ fyYear: fy }); }}
          className="text-sm font-semibold bg-primary text-primary-foreground px-3 py-1.5 rounded-lg hover:bg-primary-hover"
        >
          + Add Entry
        </button>
      </div>

      {/* Form */}
      {showForm && (
        <form onSubmit={handleSubmit(onSubmit)} className="bg-muted/60 border rounded-lg p-4 space-y-4">
          <input type="hidden" {...register('fyYear')} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="field-required block text-sm font-medium mb-1">Source Type</label>
              <select {...register('sourceType')} className="input">
                <option value="">Select type</option>
                {Object.entries(SOURCE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
              {errors.sourceType && <p className="text-danger-ink text-xs mt-1">{errors.sourceType.message}</p>}
            </div>
            <div>
              <label className="field-required block text-sm font-medium mb-1">Description</label>
              <input {...register('description')} className="input" placeholder="e.g. SBI FD Interest" />
              {errors.description && <p className="text-danger-ink text-xs mt-1">{errors.description.message}</p>}
            </div>
            <div>
              <label className="field-required block text-sm font-medium mb-1">Amount (₹)</label>
              <input type="number" step="0.01" {...register('amount')} className="input" />
              {errors.amount && <p className="text-danger-ink text-xs mt-1">{errors.amount.message}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">
                {sourceType === 'FOREIGN_DIVIDEND' ? 'Foreign Withholding Tax (₹ equivalent) — optional' : 'TDS Deducted (₹) — optional'}
              </label>
              <input type="number" step="0.01" {...register('tdsDeducted')} className="input" placeholder="0" />
              {sourceType === 'FOREIGN_DIVIDEND' && (
                <p className="text-xs text-caution-ink mt-1">Stored for DTAA credit reference. Taxed at slab rate.</p>
              )}
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium mb-1">Notes (optional)</label>
              <input {...register('notes')} className="input" placeholder="Optional" />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="bg-primary text-primary-foreground px-4 py-2 rounded-xl font-semibold hover:bg-primary-hover text-sm">
              {editId ? 'Update' : 'Add Entry'}
            </button>
            <button type="button" onClick={() => { setShowForm(false); setEditId(null); reset(); }} className="text-sm text-muted-foreground hover:underline px-2">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Entries table */}
      {entries.length === 0 ? (
        <p className="text-muted-foreground text-sm text-center py-8">No other income entries for {fy}. Add your first entry above.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground border-b">
                <th className="pb-2 pr-3">Description</th>
                <th className="pb-2 pr-3">Type</th>
                <th className="pb-2 pr-3 text-right">Amount</th>
                <th className="pb-2 pr-3 text-right">TDS / WHT</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-b last:border-0 hover:bg-muted/60">
                  <td className="py-2 pr-3 font-medium">{e.description}</td>
                  <td className="py-2 pr-3 text-muted-foreground">{SOURCE_LABELS[e.sourceType]}</td>
                  <td className="py-2 pr-3 text-right">{formatCurrency(Number(e.amount))}</td>
                  <td className="py-2 pr-3 text-right text-muted-foreground">{e.tdsDeducted ? formatCurrency(Number(e.tdsDeducted)) : '—'}</td>
                  <td className="py-2 flex gap-2">
                    {(
                      <>
                        <button onClick={() => startEdit(e)} className="text-info-ink hover:underline text-xs">Edit</button>
                        <button onClick={() => deleteMutation.mutate(e.id)} className="text-danger-ink hover:underline text-xs">Delete</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
