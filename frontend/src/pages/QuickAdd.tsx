import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X, CalendarDays, Pencil, Delete } from 'lucide-react';
import api from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAccounts, useCategories } from '@/hooks/useTransactionFormOptions';
import { ThemeToggle } from '@/components/shared/ThemeToggle';
import { formatAccountOption, UNTRACKED } from '@/lib/accountFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { getISTDateKey } from '@/lib/financialYear';
import { CHART_PALETTE } from '@/lib/chartUtils';
import { amountInWords, formatKeypadAmount, keypadValue, pressKey, type KeypadKey } from '@/lib/amountWords';
import { cn } from '@/lib/utils';

type EntryType = 'EXPENSE' | 'INCOME' | 'TRANSFER';
const TYPES: [EntryType, string][] = [['EXPENSE', 'Expense'], ['INCOME', 'Income'], ['TRANSFER', 'Transfer']];
const KEYS: KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
const KEY_LABEL: Partial<Record<KeypadKey, string>> = { '.': 'Decimal point', del: 'Delete' };

const SELECT = 'h-11 w-full rounded-xl border border-border bg-card px-3 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-ring';

/** "Today", "Yesterday", or "5 Dec", for the date button. */
function dateLabel(date: string, now: Date): string {
  const today = getISTDateKey(now);
  const yesterday = getISTDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  if (date === today) return 'Today';
  if (date === yesterday) return 'Yesterday';
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/**
 * Quick add, as the reskin draws it for the phone: a keypad-first screen, the amount
 * spelt out under it, then what it was for and where it came from. It stands outside the
 * app frame, so it fills the screen; "+" in the phone tab bar opens it.
 */
export default function QuickAddPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { isAdmin, viewUserId, members } = useMemberSelector();

  const [type, setType] = useState<EntryType>('EXPENSE');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [externalAccount, setExternalAccount] = useState('');
  const [date, setDate] = useState(() => getISTDateKey(new Date()));
  // Whose entry it is. An admin can add for anyone; a member only for themselves.
  const [forUserId, setForUserId] = useState<string | undefined>(viewUserId ?? user?.id);
  const [saved, setSaved] = useState(false);

  const ownerId = forUserId ?? user?.id;
  const { data: categories = [] } = useCategories();
  const { data: accounts = [] } = useAccounts(isAdmin ? ownerId : undefined);

  const typeCategories = type === 'TRANSFER' ? [] : categories
    .filter((c: any) => c.type === type && !c.parentId)
    .sort((a: any, b: any) => a.name.localeCompare(b.name));
  const category = typeCategories.find((c: any) => c.id === categoryId);
  const value = keypadValue(amount);
  const fromUntracked = type === 'TRANSFER' && fromAccountId === UNTRACKED;
  const toUntracked = type === 'TRANSFER' && toAccountId === UNTRACKED;
  const isUntrackedTransfer = fromUntracked || toUntracked;
  // Also rejects UNTRACKED on both sides since both equal the same sentinel.
  const transferReady = type !== 'TRANSFER' || (!!fromAccountId && !!toAccountId && fromAccountId !== toAccountId);
  const canSave = value > 0 && transferReady;

  function press(key: KeypadKey) {
    setAmount((a) => pressKey(a, key));
    setSaved(false);
  }

  // A hardware keyboard types into the keypad too, unless a field has the focus; Enter
  // saves. The handler is registered once, so it calls the latest save through a ref.
  const enterRef = useRef<() => void>(() => {});
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (e.isComposing || (target && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Enter') {
        // A focused button (a chip, Close) acts on Enter itself.
        if (target?.tagName === 'BUTTON') return;
        e.preventDefault();
        enterRef.current();
        return;
      }
      const key = e.key === 'Backspace' ? 'del' : /^[0-9.]$/.test(e.key) ? e.key as KeypadKey : null;
      if (!key) return;
      e.preventDefault();
      setAmount((a) => pressKey(a, key));
      setSaved(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A category or account belongs to one type and one person: scrub synchronously on type switch
  // so the UNTRACKED sentinel can never leak into a non-TRANSFER submit during a transient render.
  function selectType(next: EntryType) {
    setType(next);
    setCategoryId('');
    if (next !== 'TRANSFER') {
      setFromAccountId((v) => (v === UNTRACKED ? '' : v));
      setToAccountId((v) => (v === UNTRACKED ? '' : v));
      setExternalAccount('');
    }
  }
  useEffect(() => {
    setFromAccountId('');
    setToAccountId('');
    setExternalAccount('');
  }, [ownerId]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const externalName = isUntrackedTransfer ? externalAccount.trim() || undefined : undefined;
      const defaultDescription = type === 'TRANSFER'
        ? fromUntracked
          ? `Transfer from ${externalName ?? 'external account'}`
          : toUntracked
            ? `Transfer to ${externalName ?? 'external account'}`
            : 'Transfer'
        : category?.name ?? TYPES.find(([t]) => t === type)![1];
      return api.post('/transactions', {
        // The server requires one; a blank note reads as what was picked.
        description: description.trim() || defaultDescription,
        amount: value,
        type,
        date,
        categoryId: type === 'TRANSFER' ? undefined : categoryId || undefined,
        bankAccountId: fromAccountId && fromAccountId !== UNTRACKED ? fromAccountId : undefined,
        transferToAccountId: type === 'TRANSFER' && !toUntracked ? toAccountId : undefined,
        untrackedAccount: isUntrackedTransfer ? true : undefined,
        transferExternalAccount: externalName,
      }, {
        params: isAdmin && ownerId && ownerId !== user?.id ? { targetUserId: ownerId } : {},
      });
    },
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Transaction added', variant: 'success' });
      setSaved(true);
      setAmount('');
      setDescription('');
      setExternalAccount('');
    },
  });

  enterRef.current = () => { if (canSave && !saveMutation.isPending) saveMutation.mutate(); };

  const saveLabel = saved && !amount
    ? 'Saved · add another'
    : value > 0
      ? `Save ₹${formatKeypadAmount(amount)}${type === 'EXPENSE' && category ? ` · ${category.name}` : ''}`
      : 'Enter an amount';
  const words = amountInWords(amount);

  // The people an entry can be for: everyone to an admin, with "Me" first.
  const people = isAdmin
    ? [...members].sort((a, b) => (a.id === user?.id ? -1 : b.id === user?.id ? 1 : a.name.localeCompare(b.name)))
    : [];

  return (
    <div className="flex min-h-screen justify-center bg-transparent">
      <div className="sig-arrive flex w-full max-w-md flex-col gap-4 px-4 pb-4 pt-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Close"
            // 'default' is the key of the first entry the app loaded with: going back from
            // there would leave the app, so go home instead.
            onClick={() => (location.key !== 'default' ? navigate(-1) : navigate('/'))}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-foreground hover:bg-muted"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
          <h1 className="flex-1 text-center font-display text-lg font-semibold">New entry</h1>
          <ThemeToggle />
          <label className="relative flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring">
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            {dateLabel(date, new Date())}
            <input
              type="date"
              aria-label="Date"
              value={date}
              max={getISTDateKey(new Date())}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        </div>

        <div role="group" aria-label="Type" className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {TYPES.map(([t, label]) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => selectType(t)}
              className={cn('h-10 rounded-[10px] text-sm font-semibold', type === t ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground')}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="py-2 text-center" aria-live="polite">
          <p
            data-testid="quick-amount"
            className={cn(
              'font-display text-[56px] font-semibold leading-none tracking-[-0.02em] tabular-nums',
              !amount ? 'text-muted-foreground/60' : type === 'INCOME' ? 'text-success-ink' : 'text-foreground',
            )}
          >
            <span className="mr-1 align-top text-2xl text-primary-text">₹</span>{formatKeypadAmount(amount)}
          </p>
          <p className="mt-1.5 min-h-[18px] text-xs text-muted-foreground">{words}</p>
        </div>

        <label className="flex h-12 items-center gap-3 rounded-2xl bg-card px-4 focus-within:ring-2 focus-within:ring-ring">
          <Pencil className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <input
            aria-label="What was it for"
            placeholder="What was it for? (optional)"
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="h-full flex-1 bg-transparent text-sm focus:outline-none"
          />
        </label>

        {typeCategories.length > 0 && (
          <div role="group" aria-label="Category" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {typeCategories.map((c: any, i: number) => {
              const color = c.color ?? CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length];
              const on = categoryId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setCategoryId(on ? '' : c.id)}
                  className={cn(
                    'flex h-11 shrink-0 items-center gap-2 rounded-full border-[1.5px] px-4 text-sm',
                    on ? 'font-bold' : 'border-transparent bg-muted font-semibold text-muted-foreground',
                  )}
                  style={on ? { borderColor: color } : undefined}
                >
                  <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                  {c.name}
                </button>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-[minmax(48px,auto)_1fr] items-center gap-x-3 gap-y-3 text-sm">
          <label htmlFor="quick-from" className="text-muted-foreground">{type === 'INCOME' ? 'Into' : 'From'}</label>
          <select
            id="quick-from"
            value={fromAccountId}
            onChange={(e) => {
              const next = e.target.value;
              const nextTo = next && next === toAccountId ? '' : toAccountId;
              setFromAccountId(next);
              if (nextTo !== toAccountId) setToAccountId(nextTo);
              if (next !== UNTRACKED && nextTo !== UNTRACKED) setExternalAccount('');
            }}
            className={SELECT}
          >
            <option value="">{type === 'TRANSFER' ? 'Choose an account' : 'No account'}</option>
            {type === 'TRANSFER' && (
              <option value={UNTRACKED}>Untracked / external account</option>
            )}
            {accounts.map((a: any) => <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>)}
          </select>
          {type === 'TRANSFER' && (
            <>
              <label htmlFor="quick-to" className="text-muted-foreground">To</label>
              <select
                id="quick-to"
                value={toAccountId}
                onChange={(e) => {
                  const next = e.target.value;
                  setToAccountId(next);
                  if (fromAccountId !== UNTRACKED && next !== UNTRACKED) setExternalAccount('');
                }}
                className={SELECT}
              >
                <option value="">Choose an account</option>
                {fromAccountId !== UNTRACKED && (
                  <option value={UNTRACKED}>Untracked / external account</option>
                )}
                {accounts.filter((a: any) => a.id !== fromAccountId).map((a: any) => (
                  <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>
                ))}
              </select>
              {isUntrackedTransfer && (
                <>
                  <label htmlFor="quick-external" className="text-muted-foreground">External</label>
                  <input
                    id="quick-external"
                    aria-label="External account name"
                    value={externalAccount}
                    onChange={(e) => setExternalAccount(e.target.value)}
                    maxLength={120}
                    placeholder="e.g. Zerodha, Spouse's account"
                    autoComplete="off"
                    className={SELECT}
                  />
                  <p className="col-span-2 text-xs text-muted-foreground">
                    One-sided transfer: updates only your tracked account and stays out of spending and income.
                  </p>
                </>
              )}
            </>
          )}
          {people.length > 1 && (
            <>
              <span className="text-muted-foreground">For</span>
              <div role="group" aria-label="For" className="grid grid-cols-4 gap-2">
                {people.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={ownerId === m.id}
                    onClick={() => setForUserId(m.id)}
                    className={cn(
                      'h-11 truncate rounded-xl border-[1.5px] px-1 text-[13px] font-bold',
                      ownerId === m.id ? 'border-primary bg-primary/10 text-primary-text' : 'border-transparent bg-muted text-muted-foreground',
                    )}
                  >
                    {m.id === user?.id ? 'Me' : m.name.split(' ')[0]}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="mt-auto grid grid-cols-3 gap-2 pt-2">
          {KEYS.map((k) => (
            <button
              key={k}
              type="button"
              aria-label={KEY_LABEL[k] ?? k}
              // A tap must not take the focus: a focused key would be pressed again by
              // Enter, on top of Enter's own save.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => press(k)}
              className="flex h-14 items-center justify-center rounded-2xl bg-card font-display text-2xl font-semibold active:scale-[0.97]"
            >
              {k === 'del' ? <Delete className="h-6 w-6" aria-hidden="true" /> : k}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => saveMutation.mutate()}
          disabled={!canSave || saveMutation.isPending}
          className="h-14 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-60"
        >
          {saveMutation.isPending ? 'Saving…' : saveLabel}
        </button>
      </div>
    </div>
  );
}
