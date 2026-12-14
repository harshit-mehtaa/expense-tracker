import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { ordinal } from './display';
import { invalidateNetWorth } from '@/lib/queryInvalidation';
import { Dialog } from '@/components/shared/Dialog';
import { BigFigure, Note, PreviewBlock } from '@/components/shared/Preview';
import { formatINRWhole } from '@/lib/indianFormat';

// The Add / Edit account dialog. One form for every account type: the type chips at the
// top decide which of the card, bank and balance fields show, and which of them are sent.

export const BANKS = ['HDFC Bank', 'SBI', 'ICICI Bank', 'Axis Bank', 'Kotak Bank', 'PNB', 'Bank of Baroda', 'Canara Bank', 'Yes Bank', 'IDFC First Bank', 'Other'];
const OTHER_BANK = 'Other';

/** The chips, in the reskin's order and wording. CASH is system-managed (one wallet per
 *  person, auto-provisioned), so it is never offered. */
export const ACCOUNT_TYPE_CHIPS: ReadonlyArray<readonly [string, string]> = [
  ['SAVINGS', 'Savings'], ['CURRENT', 'Current'], ['SALARY', 'Salary'],
  ['CREDIT_CARD', 'Credit card'], ['DEBIT_CARD', 'Debit card'], ['PREPAID_CARD', 'Prepaid card'],
  ['NRE', 'NRE'], ['NRO', 'NRO'], ['PPF', 'PPF'], ['EPF', 'EPF'], ['DEMAT', 'Demat'],
];

export const CARD_TYPES = ['CREDIT_CARD', 'DEBIT_CARD', 'PREPAID_CARD'];
/** Accounts a bank runs, which have an IFSC and can take UPI. */
export const BANK_TYPES = ['SAVINGS', 'CURRENT', 'SALARY', 'NRE', 'NRO', 'CASH'];
export const isCardType = (type?: string | null) => CARD_TYPES.includes(type ?? '');

// `''` (a blank number input or "Not set" option) means "clear this field": preprocessed
// to `null` so cleanAccountPayload can tell it apart from `undefined` ("not rendered for
// this type"). See accounts.ts's backend `.nullable()` precedent.
const optionalDaySchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z.coerce.number<number>().int().min(1, 'Use day 1-31').max(31, 'Use day 1-31').nullable().optional(),
);

const optionalPositiveAmountSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z.coerce.number<number>().min(0, 'Must be 0 or more').nullable().optional(),
);

const accountSchema = z.object({
  bankName: z.string().min(1, 'Required'),
  customBankName: z.string().trim().optional(),
  accountType: z.string(),
  ownerId: z.string().optional(),
  accountNumber: z.string()
    .trim()
    .regex(/^[A-Za-z0-9 -]*$/, 'Only letters, numbers, spaces, and hyphens')
    .max(34, 'Too long')
    .optional(),
  ifscCode: z.string()
    .trim()
    .regex(/^$|^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Enter a valid IFSC code')
    .optional(),
  // Blank means ₹0: the field is optional, and imports move the balance from there.
  currentBalance: z.coerce.number<number>().default(0),
  /** Credit cards only. Which side of zero the entered amount belongs on. Not sent to the
   *  API — it decides the sign of `currentBalance`. */
  isCreditBalance: z.boolean().default(false),
  upiId: z.string().optional(),
  creditLimit: optionalPositiveAmountSchema,
  billingCycleStartDay: optionalDaySchema,
  billingCycleEndDay: optionalDaySchema,
  paymentDueDay: optionalDaySchema,
}).superRefine((data, ctx) => {
  if (data.bankName === OTHER_BANK && !data.customBankName?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Bank name is required', path: ['customBankName'] });
  }
});

type AccountForm = z.infer<typeof accountSchema>;
type AccountFormInput = z.input<typeof accountSchema>;
// The wire payload allows explicit `null` on every clearable field — distinct from the
// RHF form-value type above, whose inputs always read back a plain string/number.
type AccountPayload = Omit<AccountForm, 'customBankName' | 'isCreditBalance' | 'ownerId' | 'accountNumber' | 'ifscCode' | 'upiId'> & {
  accountNumber?: string | null;
  ifscCode?: string | null;
  upiId?: string | null;
};

export function cleanAccountPayload(data: AccountForm): AccountPayload {
  const bankName = data.bankName === OTHER_BANK ? data.customBankName?.trim() : data.bankName.trim();
  const type = data.accountType;
  const isCreditCard = type === 'CREDIT_CARD';
  const isBank = BANK_TYPES.includes(type);
  // The user says which side of zero a card balance is on. Inferring it from the stored
  // sign made a wrongly-signed card impossible to correct: a card holding what was
  // actually owed stayed a positive asset for good, inflating net worth by twice the
  // amount.
  const currentBalance = isCreditCard
    ? (data.isCreditBalance ? 1 : -1) * Math.abs(Number(data.currentBalance) || 0)
    : data.currentBalance;

  // Null clears a field the user actually sees and can edit; undefined leaves untouched
  // whatever this type doesn't render — mixing the two up either fails to clear a field
  // the user just blanked out, or silently wipes one they never saw.
  return {
    bankName: bankName ?? '',
    accountType: type,
    accountNumber: data.accountNumber?.trim() || null,
    ifscCode: isBank ? data.ifscCode?.trim().toUpperCase() || null : undefined,
    currentBalance,
    upiId: isBank ? data.upiId?.trim() || null : undefined,
    creditLimit: isCreditCard ? (Number.isFinite(data.creditLimit) ? data.creditLimit : null) : undefined,
    billingCycleStartDay: isCreditCard ? (data.billingCycleStartDay ?? null) : undefined,
    billingCycleEndDay: isCreditCard ? (data.billingCycleEndDay ?? null) : undefined,
    paymentDueDay: isCreditCard ? (data.paymentDueDay ?? null) : undefined,
  };
}

const FIELD = 'h-11 w-full rounded-xl border border-border-strong bg-card px-3.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

/** A labelled control with an optional hint and error, wired up for screen readers. */
function Field({ id, label, required, optional, hint, error, className, children }: {
  id: string;
  label: string;
  required?: boolean;
  optional?: boolean;
  hint?: string;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[13px] font-semibold text-subtle">
        {label}
        {required && <span className="text-danger-ink" aria-hidden="true"> *</span>}
        {optional && <span className="font-medium text-muted-foreground"> (optional)</span>}
      </label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function typeWord(type: string): string {
  const label = ACCOUNT_TYPE_CHIPS.find(([value]) => value === type)?.[1] ?? type;
  // "Add credit card account", but "Add NRE account".
  return label === label.toUpperCase() ? label : label.toLowerCase();
}

export function AccountDialog({ account, onClose }: {
  /** The account being edited; null to add one. */
  account: any | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const editing = account !== null;

  const { register, handleSubmit, setValue, watch, formState: { errors } } = useForm<AccountFormInput, unknown, AccountForm>({
    resolver: zodResolver(accountSchema),
    defaultValues: editing ? editValues(account) : {
      bankName: BANKS[0], accountType: 'SAVINGS', currentBalance: '' as unknown as number, isCreditBalance: false,
      ownerId: viewUserId ?? user?.id ?? '',
    },
  });
  const type = watch('accountType');
  const bankName = watch('bankName');
  const ownerId = watch('ownerId');
  const isCreditCard = type === 'CREDIT_CARD';
  const isCard = isCardType(type);
  const isBank = BANK_TYPES.includes(type);
  const isCreditBalance = watch('isCreditBalance') === true;
  const typeLabel = ACCOUNT_TYPE_CHIPS.find(([value]) => value === type)?.[1] ?? type;
  const shownName = (bankName === OTHER_BANK ? watch('customBankName') : bankName) || 'New account';
  const digits = String(watch('accountNumber') ?? '').replace(/\D/g, '');
  const balanceText = String(watch('currentBalance') ?? '').trim();
  const balance = balanceText === '' || Number.isNaN(Number(balanceText)) ? 0 : Math.abs(Number(balanceText));
  const limitText = String(watch('creditLimit') ?? '').trim();
  const limit = limitText === '' || Number.isNaN(Number(limitText)) ? 0 : Number(limitText);
  const statementDay = Number(watch('billingCycleEndDay')) || null;
  const dueDay = Number(watch('paymentDueDay')) || null;
  const owes = isCreditCard && !isCreditBalance && balance > 0;


  const save = useMutation({
    mutationFn: (data: AccountForm) => (editing
      ? api.put(`/accounts/${account.id}`, cleanAccountPayload(data))
      // An admin says whose account this is; the server ignores the choice from anyone else.
      : api.post('/accounts', cleanAccountPayload(data), { params: isAdmin && data.ownerId ? { userId: data.ownerId } : {} })),
    // A balance is part of net worth, so Home and Reports refresh too.
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['accounts'] }); invalidateNetWorth(qc); onClose(); },
  });

  return (
    <Dialog
      title={editing ? 'Edit account' : 'Add account'}
      subtitle={editing ? account.bankName : 'Only bank and type are required. You can fill the rest later.'}
      size="wide"
      onClose={onClose}
      onSubmit={handleSubmit((data) => save.mutate(data))}
      preview={<>
        <BigFigure
          label={isCreditCard ? (isCreditBalance ? 'Credit balance' : 'Amount owed') : editing ? 'Balance' : 'Starting balance'}
          sub={limit > 0 && isCreditCard ? `${Math.round((isCreditBalance ? 0 : balance) / limit * 100)}% of a ₹${formatINRWhole(limit)} limit` : undefined}
        >
          <span className={owes ? 'text-warning-ink' : undefined}>₹{formatINRWhole(balance)}</span>
        </BigFigure>
        <PreviewBlock title="On the Accounts page">
          <p className="text-[13.5px] font-semibold">{shownName}</p>
          <p className="text-[12.5px] text-muted-foreground">{[typeLabel, digits.length >= 4 ? `••${digits.slice(-4)}` : null].filter(Boolean).join(' · ')}</p>
          {isCreditCard && (
            <p className="text-[12.5px] text-muted-foreground">
              {[statementDay ? `Statement on the ${ordinal(statementDay)}` : null, dueDay ? `pay by the ${ordinal(dueDay)}` : 'No due day yet'].filter(Boolean).join(', ')}
            </p>
          )}
        </PreviewBlock>
        <Note tone={owes ? 'orange' : 'slate'}>
          {isCreditCard
            ? (isCreditBalance ? 'A credit balance counts as an asset in net worth.' : 'What you owe on a card counts as a liability in net worth.')
            : 'The balance counts toward net worth. Imported statements keep it up to date.'}
        </Note>
      </>}
      footer={<>
        <Button type="button" variant="outline" className="h-11" onClick={onClose}>Cancel</Button>
        <Button type="submit" className="h-11 px-[18px]" disabled={save.isPending}>
          {editing ? 'Save changes' : `Add ${typeWord(type)} account`}
        </Button>
      </>}
    >
              <div className="flex flex-col gap-2">
                <span id="account-type-label" className="text-[13px] font-semibold text-subtle">Account type</span>
                <div role="group" aria-labelledby="account-type-label" className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-2">
                  {ACCOUNT_TYPE_CHIPS.map(([value, label]) => {
                    const pressed = type === value;
                    // A card can't become a bank account or the reverse: the fields each
                    // keeps (limit and cycle, IFSC and UPI) don't carry across.
                    const locked = editing && isCardType(value) !== isCardType(account.accountType);
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={pressed}
                        disabled={locked}
                        onClick={() => setValue('accountType', value, { shouldDirty: true })}
                        className={cn(
                          'h-11 rounded-xl px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                          pressed
                            ? 'border-2 border-primary bg-primary/[0.08] text-primary-text'
                            : 'border border-border-strong bg-card text-subtle hover:bg-muted',
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field id="account-bank-name" label="Bank or institution" required error={errors.bankName?.message}>
                  <select id="account-bank-name" {...register('bankName')} aria-required="true" className={FIELD}>
                    {BANKS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </Field>
                {isAdmin && !editing && (
                  <Field id="account-owner" label="Belongs to">
                    {/* Controlled: the member list can arrive after the form mounts. */}
                    <select id="account-owner" value={ownerId} onChange={(e) => setValue('ownerId', e.target.value)} className={FIELD}>
                      {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </Field>
                )}
                {bankName === OTHER_BANK && (
                  <Field id="account-custom-bank-name" label="Bank name" required error={errors.customBankName?.message}>
                    <input id="account-custom-bank-name" {...register('customBankName')} aria-required="true" placeholder="Enter bank name" autoComplete="organization" className={FIELD} />
                  </Field>
                )}
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                {/* The design asks for "Last 4 digits · We never store full numbers". This
                    app does keep the number it is given (masked until revealed), so the
                    field says that instead. */}
                <Field
                  id="account-number"
                  label={isCard ? 'Card number' : 'Account number'}
                  optional
                  hint="Shown masked, as ••last 4 digits, until you reveal it"
                  error={errors.accountNumber?.message}
                >
                  <input
                    id="account-number"
                    {...register('accountNumber')}
                    aria-describedby="account-number-hint"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={isCard ? 'Last 4 digits are enough' : 'Full account number'}
                    className={FIELD}
                  />
                </Field>
              </div>

              {isCreditCard && (
                <div className="flex flex-col gap-3.5 rounded-2xl bg-violet/[0.12] p-4">
                  <span className="font-bold text-violet-ink">Card details for statement and due-date tracking</span>
                  <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                    <Field id="credit-limit" label="Credit limit" error={errors.creditLimit?.message}>
                      <input id="credit-limit" {...register('creditLimit')} type="number" step="0.01" min={0} placeholder="₹" className={FIELD} />
                    </Field>
                    <DaySelect id="billing-cycle-start-day" label="Cycle starts" field={register('billingCycleStartDay')} />
                    <DaySelect id="billing-cycle-end-day" label="Statement day" field={register('billingCycleEndDay')} />
                    <DaySelect id="payment-due-day" label="Payment due" field={register('paymentDueDay')} />
                  </div>
                </div>
              )}

              {isBank && (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field id="account-ifsc-code" label="IFSC" optional error={errors.ifscCode?.message}>
                    <input id="account-ifsc-code" {...register('ifscCode')} maxLength={11} autoCapitalize="characters" placeholder="HDFC0001234" className={FIELD} />
                  </Field>
                  <Field id="account-upi-id" label="UPI ID" optional>
                    <input id="account-upi-id" {...register('upiId')} placeholder="name@bank" className={FIELD} />
                  </Field>
                </div>
              )}

              <Field
                id="account-current-balance"
                label={isCreditCard ? (isCreditBalance ? 'Credit balance' : 'Amount owed') : 'Current balance'}
                optional={!editing}
                hint={isCreditCard
                  ? isCreditBalance
                    ? 'Money the card issuer owes you, so it counts as an asset.'
                    : 'What you owe on the card now. It counts as a liability.'
                  : editing ? undefined : 'Leave empty to start at ₹0; imported statements then build it up.'}
              >
                <input
                  id="account-current-balance"
                  {...register('currentBalance')}
                  aria-describedby={isCreditCard || !editing ? 'account-current-balance-hint' : undefined}
                  type="number"
                  step="0.01"
                  placeholder="₹0"
                  className={FIELD}
                />
              </Field>
              {/* Which side of zero the amount belongs on. The form used to infer this from
                  the stored sign, which meant a card holding what was actually owed could
                  never be corrected — it stayed an asset for good. */}
              {isCreditCard && (
                <label className="-mt-2 flex items-start gap-2 text-sm">
                  <input id="account-is-credit-balance" type="checkbox" {...register('isCreditBalance')} className="mt-1 h-4 w-4 accent-primary" />
                  <span>
                    This is a credit balance, not an amount owed
                    <span className="block text-xs text-muted-foreground">Tick only if the card is overpaid or holds a refund.</span>
                  </span>
                </label>
              )}

              {save.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {(save.error as any)?.response?.data?.message ?? 'Account could not be saved'}
                </p>
              )}
    </Dialog>
  );
}

function DaySelect({ id, label, field }: { id: string; label: string; field: UseFormRegisterReturn }) {
  return (
    <Field id={id} label={label}>
      <select id={id} {...field} className={FIELD}>
        <option value="">Not set</option>
        {DAYS.map((day) => <option key={day} value={day}>{ordinal(day)} of month</option>)}
      </select>
    </Field>
  );
}

function editValues(account: any): Partial<AccountForm> {
  const isKnownBank = BANKS.includes(account.bankName) && account.bankName !== OTHER_BANK;
  const isCreditCard = account.accountType === 'CREDIT_CARD';
  return {
    bankName: isKnownBank ? account.bankName : OTHER_BANK,
    customBankName: isKnownBank ? '' : account.bankName,
    accountType: account.accountType,
    accountNumber: account.accountNumber ?? '',
    ifscCode: account.ifscCode ?? '',
    currentBalance: isCreditCard ? Math.abs(Number(account.currentBalance)) : Number(account.currentBalance),
    isCreditBalance: isCreditCard && Number(account.currentBalance) > 0,
    upiId: account.upiId ?? '',
    creditLimit: account.creditLimit != null ? Number(account.creditLimit) : ('' as unknown as number),
    // Selects read back strings; '' is "Not set".
    billingCycleStartDay: (account.billingCycleStartDay ?? '') as unknown as number,
    billingCycleEndDay: (account.billingCycleEndDay ?? '') as unknown as number,
    paymentDueDay: (account.paymentDueDay ?? '') as unknown as number,
  };
}
