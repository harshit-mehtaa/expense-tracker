import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import { loansApi, type Loan, type RecordPrepaymentInput } from '@/api/loans';
import { invalidateNetWorth, invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useToast } from '@/contexts/ToastContext';
import { useDebounced } from '@/hooks/useDebounced';
import { formatINRWhole } from '@/lib/indianFormat';
import { toDateInputValue } from '@/lib/dateFormat';
import { formatAccountOption } from '@/lib/accountFormat';
import { monthYear } from '@/lib/loanMaths';
import api from '@/lib/api';
import { loanName, localDay } from './loanDisplay';

type Mode = RecordPrepaymentInput['mode'];

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
const loanOption = (l: Loan) => `${loanName(l)} · ${rupees(l.outstandingBalance)} left`;

/** A figure in the green preview band. */
function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-subtle">{label}</span>
      <span className="figure text-[22px] leading-tight tracking-[-0.02em] text-success-ink">{value}</span>
    </div>
  );
}

/**
 * Record a prepayment that actually happened: an expense from the account it was paid
 * from, the balance cut by it, and the EMI or the end date moved to match. The preview is
 * the server's, worked out exactly as recording does, and updates as the figures change.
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
  // A loan not on offer (closed meanwhile) falls back to the first that is.
  const [loanId, setLoanId] = useState(
    loans.some((l) => l.id === initialLoanId) ? initialLoanId! : loans[0]?.id ?? '',
  );
  const loan = loans.find((l) => l.id === loanId);
  const [amount, setAmount] = useState(initialAmount ? String(Math.round(initialAmount)) : '');
  const [date, setDate] = useState(toDateInputValue(new Date()));
  const [bankAccountId, setBankAccountId] = useState(loan?.bankAccountId ?? '');
  const [charge, setCharge] = useState('');
  const [mode, setMode] = useState<Mode>('reduce_tenure');

  const pickLoan = (id: string) => {
    setLoanId(id);
    setBankAccountId(loans.find((l) => l.id === id)?.bankAccountId ?? '');
  };

  // The payment is the loan's primary owner's, so their accounts are the ones offered.
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', loan?.userId],
    queryFn: () => api.get<{ data: any[] }>('/accounts', { params: { userId: loan?.userId } }).then((r) => r.data.data),
    enabled: !!loan,
  });

  const value = Number(amount);
  const amountValid = amount.trim() !== '' && value > 0;
  const chargeValue = Number(charge);
  const chargeInvalid = charge.trim() !== '' && !(chargeValue >= 0);

  const key = `${loanId}|${value}|${mode}`;
  const settled = useDebounced(key, 250) === key;
  const preview = useQuery({
    queryKey: ['loan-prepay-preview', key],
    queryFn: () => loansApi.previewPrepayment(loanId, { amount: value, mode }),
    enabled: !!loan && amountValid && settled,
    retry: false,
  });
  const plan = preview.data;
  const previewError = (preview.error as any)?.response?.data?.message as string | undefined;

  const record = useMutation({
    mutationFn: () => loansApi.recordPrepayment(loanId, {
      amount: value,
      date,
      mode,
      bankAccountId: bankAccountId || null,
      chargeAmount: chargeValue > 0 ? chargeValue : null,
    }),
    onSuccess: () => {
      // The loan's figures, its schedule and history, and the new ledger expenses.
      // The payment and any charge are ledger expenses: everything a transaction moves.
      invalidateTransactionMutationCaches(qc);
      invalidateNetWorth(qc);
      qc.invalidateQueries({ queryKey: ['loan-amort', loanId] });
      qc.invalidateQueries({ queryKey: ['loan-prepayments', loanId] });
      // Assets show each secured loan's outstanding balance.
      qc.invalidateQueries({ queryKey: ['assets'] });
      toast({ title: 'Prepayment recorded', variant: 'success' });
      onClose();
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Could not record the prepayment', variant: 'error' }),
  });

  const canSave = !!loan && amountValid && !!date && !chargeInvalid && !!plan && !previewError && !record.isPending;
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (canSave) record.mutate();
  };

  const saved = plan ? Math.max(plan.interestBefore - plan.interestAfter, 0) : 0;

  return (
    <Dialog
      title="Record prepayment"
      subtitle="Part-payment towards a loan"
      onClose={onClose}
      onSubmit={onSubmit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!canSave}>{record.isPending ? 'Recording…' : 'Record prepayment'}</Button>
      </>}
    >
      <Field id="prepay-loan" label="Loan" required>
        <select id="prepay-loan" value={loanId} onChange={(e) => pickLoan(e.target.value)} className={FIELD}>
          {loans.map((l) => <option key={l.id} value={l.id}>{loanOption(l)}</option>)}
        </select>
      </Field>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3.5">
        <Field id="prepay-amount" label="Amount" required>
          <AmountInput
            id="prepay-amount"
            data-autofocus=""
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
          />
        </Field>
        <Field id="prepay-date" label="Paid on" required>
          <input id="prepay-date" type="date" value={date} max={toDateInputValue(new Date())} onChange={(e) => setDate(e.target.value)} className={FIELD} />
        </Field>
        <Field id="prepay-account" label="Paid from">
          <select id="prepay-account" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} className={FIELD}>
            <option value="">Not from a tracked account</option>
            {accounts.map((a: any) => <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>)}
          </select>
        </Field>
      </div>

      {/* One column of the row above wide, as the design lays it out. */}
      <Field
        id="prepay-charge"
        label="Prepayment charge"
        optional
        className="sm:max-w-[226px]"
        error={chargeInvalid ? 'Enter the charge in rupees' : undefined}
      >
        <AmountInput id="prepay-charge" value={charge} onChange={(e) => setCharge(e.target.value)} placeholder="0" invalid={chargeInvalid} />
      </Field>

      <div className="flex flex-col gap-2">
        <span id="prepay-mode" className="text-[13px] font-semibold text-subtle">What should change?</span>
        <Segmented
          labelledBy="prepay-mode"
          value={mode}
          onChange={setMode}
          options={[{ value: 'reduce_tenure', label: 'Finish sooner' }, { value: 'reduce_emi', label: 'Lower the EMI' }]}
        />
      </div>

      {previewError ? (
        <p role="alert" className="text-sm font-semibold text-danger-ink">{previewError}</p>
      ) : plan && amountValid ? (
        <section aria-label="What this does" aria-live="polite" className="flex flex-wrap gap-x-7 gap-y-3 rounded-2xl bg-success/[0.12] px-[18px] py-4">
          <Tile label="Interest saved" value={rupees(saved)} />
          {plan.closes ? (
            <Tile label="The loan" value="Paid off" />
          ) : mode === 'reduce_tenure' ? <>
            <Tile label="New end date" value={monthYear(localDay(plan.newEndDate))} />
            <Tile label="EMI stays" value={rupees(plan.newEmi)} />
          </> : <>
            <Tile label="New EMI" value={rupees(plan.newEmi)} />
            <Tile label="Still ends" value={monthYear(localDay(plan.newEndDate))} />
          </>}
        </section>
      ) : null}

      <p className="text-[13px] text-muted-foreground">Tell your bank which option you chose; we update the schedule to match.</p>
    </Dialog>
  );
}
