/**
 * Quick add: "450 swiggy dinner" typed into the ⌘K box becomes a pre-filled Add
 * Transaction form. It deliberately understands very little, so it is never surprising:
 * an amount at the START or END, the rest as the description, and a leading "+" for
 * income. Everything else (account, category, date) is left to the form, where the
 * owner's category rules still apply on save. Anything it does not understand stays a
 * search.
 *
 * The amount stays a decimal string: it is handed to the form as typed, never through a
 * float.
 */
export type QuickAddType = 'EXPENSE' | 'INCOME';

export interface QuickAddDraft {
  amount: string;
  description: string;
  type: QuickAddType;
}

// Plain digits, or digits grouped by commas (Indian 1,28,450 or Western 128,450: the
// last group is always three digits, so a European "12,50" is not read as 1250), up to
// two decimals. Nine integer digits is ₹99 crore, past any household entry, and it keeps
// a 10-digit phone number ("recharge 9876543210") from reading as an amount.
const AMOUNT = /^₹?(\d{1,9}|\d{1,3}(?:,\d{2,3})*,\d{3})(\.\d{1,2})?$/;
const MAX_DIGITS = 9;

function parseAmount(token: string): string | null {
  const m = AMOUNT.exec(token);
  if (!m) return null;
  const digits = m[1].replace(/,/g, '');
  if (digits.length > MAX_DIGITS) return null;
  const amount = digits + (m[2] ?? '');
  return Number(amount) > 0 ? amount : null;
}

export function parseQuickAdd(input: string): QuickAddDraft | null {
  let text = input.trim().replace(/\s+/g, ' ').replace(/₹ /g, '₹');
  let type: QuickAddType = 'EXPENSE';
  if (text.startsWith('+')) {
    type = 'INCOME';
    text = text.slice(1).trim();
  }
  const words = text.split(' ');
  if (words.length < 2) return null;

  const first = parseAmount(words[0]);
  const last = parseAmount(words[words.length - 1]);
  // "2 pizzas 450": both ends read as numbers, and guessing wrong costs money. Stay a search.
  if (first !== null && last !== null) return null;
  const amount = first ?? last;
  if (amount === null) return null;
  const rest = first !== null ? words.slice(1) : words.slice(0, -1);

  const description = rest.join(' ');
  // "450 500" is a search for numbers, not an entry with a description.
  if (!/\p{L}/u.test(description)) return null;
  return { amount, description, type };
}

/** The Transactions deep link that opens the Add form pre-filled with this draft. */
export function quickAddHref(draft: QuickAddDraft): string {
  const params = new URLSearchParams({ add: '1', amount: draft.amount, description: draft.description, type: draft.type });
  return `/transactions?${params.toString()}`;
}

/** Read a draft back from the deep link; anything malformed is simply not pre-filled. */
export function draftFromParams(params: URLSearchParams): Partial<QuickAddDraft> {
  const draft: Partial<QuickAddDraft> = {};
  // The parsed value, not the raw one: "1,28,450" would show as an empty number input.
  const amount = parseAmount(params.get('amount') ?? '');
  if (amount !== null) draft.amount = amount;
  const description = params.get('description')?.trim();
  if (description) draft.description = description.slice(0, 500);
  const type = params.get('type');
  if (type === 'EXPENSE' || type === 'INCOME') draft.type = type;
  return draft;
}
