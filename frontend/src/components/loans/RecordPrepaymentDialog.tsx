import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { loansApi, type Loan } from '@/api/loans';
import { useToast } from '@/contexts/ToastContext';
import { toDateInputValue } from '@/lib/dateFormat';
import { formatAccountOption } from '@/lib/accountFormat';
import { toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import api from '@/lib/api';
import { Dialog } from '@/components/shared/Dialog';
import { loanName } from './loanDisplay';

type Mode = 'reduce_tenure' | 'reduce_emi';

interface SimulationResult {
  after: { months: number };
  savings: { interestSaved: number; monthsSaved: number };
  prepaymentCharges: number;
}

const selectClass = 'w-full h-9 rounded-md border bg-background px-2 text-sm';

/**
 * Record a prepayment that actually happened. The backend simulates it first — recording
 * without seeing the effect would ask for trust the simulation earns for free — and
 * only then offers the record form, which writes an expense and cuts the balance.
 */
export function RecordPrepaymentDialog({ loans, initialLoanId, initialAmount, onClose }: {
  /** Loans that can still be prepaid; closed ones have nothing left. */
  loans: Loan[];
  initialLoanId?: string;
  initialAmount?: number;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [loanId, setLoanId] = useState(initialLoanId ?? loans[0]?.id ?? '');
  const loan = loans.find((l) => l.id === loanId);
  const [amount, setAmount] = useState(initialAmount ? String(Math.round(initialAmount)) : '');
  const [mode, setMode] = useState<Mode>('reduce_tenure');
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [date, setDate] = useState(toDateInputValue(new Date()));
  const [notes, setNotes] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');

  // Any change after a simulation voids it: the confirm step would otherwise record
  // whatever is typed now while still showing savings for a different figure.
  const resetSimulation = () => { setResult(null); setShowRecordForm(false); };

  // A prepayment is attributed to the loan's primary owner, so their accounts are the
  // ones offered. Fetched only once the record form opens.
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', loan?.userId],
    queryFn: () => api.get<{ data: any[] }>('/accounts', { params: { userId: loan?.userId } }).then((r) => r.data.data),
    enabled: showRecordForm && !!loan,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories', 'all'],
    queryFn: () => api.get<{ data: any[] }>('/categories').then((r) => r.data.data),
    enabled: showRecordForm,
  });
  // Recorded as an EXPENSE; the backend rejects any other category type.
  const categoryOptions = useMemo(
    () => toCategoryTreeOptions(categories.filter((c: any) => c.type === 'EXPENSE')),
    [categories],
  );

  const simulateMutation = useMutation({
    mutationFn: () => loansApi.simulatePrepayment(loanId, { prepaymentAmount: Number(amount), mode }),
    onSuccess: (data) => { setResult(data); setShowRecordForm(false); },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Could not simulate the prepayment', variant: 'error' }),
  });

  const recordMutation = useMutation({
    mutationFn: () => loansApi.recordPrepayment(loanId, {
      amount: Number(amount),
      date,
      mode,
      notes: notes || undefined,
      bankAccountId: bankAccountId || null,
      categoryId: categoryId || null,
    }),
    onSuccess: () => {
      // The loan's own figures, its schedule and history, and a new ledger expense all
      // sit under different cache keys, so each is refreshed.
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['report-networth'] });
      qc.invalidateQueries({ queryKey: ['loan-amort', loanId] });
      qc.invalidateQueries({ queryKey: ['loan-prepayments', loanId] });
      qc.invalidateQueries({ queryKey: ['transactions'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      toast({ title: 'Prepayment recorded', variant: 'success' });
      onClose();
    },
    onError: (err: any) => {
      toast({ title: err?.response?.data?.message ?? 'Failed to record prepayment', variant: 'error' });
    },
  });

  return (
    <Dialog title="Record prepayment" subtitle="Money you have already paid towards a loan, over and above the EMI." onClose={onClose}>
      <div className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="prepay-loan">Loan</Label>
          <select
            id="prepay-loan"
            value={loanId}
            onChange={(e) => { setLoanId(e.target.value); resetSimulation(); }}
            className={selectClass}
          >
            {loans.map((l) => <option key={l.id} value={l.id}>{loanName(l)}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="prepay-amount">Amount (₹)</Label>
            <Input
              id="prepay-amount"
              inputMode="decimal"
              placeholder="Prepay amount (₹)"
              value={amount}
              onChange={(e) => { setAmount(e.target.value); resetSimulation(); }}
              className="h-9 text-sm"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="prepay-mode">Apply it to</Label>
            <select
              id="prepay-mode"
              value={mode}
              onChange={(e) => { setMode(e.target.value as Mode); resetSimulation(); }}
              className={selectClass}
            >
              <option value="reduce_tenure">Reduce tenure</option>
              <option value="reduce_emi">Reduce EMI</option>
            </select>
          </div>
        </div>
        <Button
          variant="outline"
          onClick={() => simulateMutation.mutate()}
          disabled={!loan || !(Number(amount) > 0) || simulateMutation.isPending}
        >
          Simulate
        </Button>
      </div>

      {result && (
        <div className="space-y-2 rounded-2xl bg-success/[0.08] p-4 text-sm">
          <p className="font-medium text-success-ink">Savings with prepayment:</p>
          <p>Interest saved: <INRDisplay amount={result.savings.interestSaved} className="font-semibold" /></p>
          <p>Months saved: <span className="font-semibold">{result.savings.monthsSaved}</span></p>
          <p>New tenure: <span className="font-semibold">{result.after.months} months</span></p>
          {result.prepaymentCharges > 0 && (
            <p className="text-xs text-muted-foreground">
              This lender charges <INRDisplay amount={result.prepaymentCharges} /> to
              prepay — not included above; add it to the amount yourself if you are
              paying it as part of this payment.
            </p>
          )}

          {!showRecordForm ? (
            <Button size="sm" variant="outline" onClick={() => setShowRecordForm(true)}>
              Record this prepayment
            </Button>
          ) : (
            <div className="space-y-2 border-t border-border pt-2">
              <p className="text-xs text-muted-foreground">
                This is real — it will reduce the outstanding balance and add an expense
                to the ledger.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="prepay-date" className="text-xs">Date</Label>
                  <Input id="prepay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 text-sm" />
                </div>
                <div>
                  <Label htmlFor="prepay-account" className="text-xs">Paid from</Label>
                  <select id="prepay-account" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} className={selectClass}>
                    <option value="">— Not set —</option>
                    {accounts.map((a: any) => <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <Label htmlFor="prepay-category" className="text-xs">Category</Label>
                <select id="prepay-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={selectClass}>
                  <option value="">— Not set —</option>
                  {categoryOptions.map(({ category, depth }) => (
                    <option key={category.id} value={category.id}>{getCategoryTreeOptionLabel(category, depth)}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="prepay-notes" className="text-xs">Notes (optional)</Label>
                <Input id="prepay-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Annual bonus" className="h-9 text-sm" />
              </div>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setShowRecordForm(false)}>Cancel</Button>
                <Button size="sm" onClick={() => recordMutation.mutate()} disabled={recordMutation.isPending}>
                  {recordMutation.isPending ? 'Recording…' : 'Confirm'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
