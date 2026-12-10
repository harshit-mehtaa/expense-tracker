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

// Plain digits, or digits grouped by commas (Indian 1,28,450 or Western 128,450), up to
// two decimals. Ten integer digits is ₹999 crore, past any household entry.
const AMOUNT = /^₹?(\d{1,10}|\d{1,3}(?:,\d{2,3})+)(\.\d{1,2})?$/;

function parseAmount(token: string): string | null {
  const m = AMOUNT.exec(token);
  if (!m) return null;
  const digits = m[1].replace(/,/g, '');
  if (digits.length > 10) return null;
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

  let amount = parseAmount(words[0]);
  let rest = words.slice(1);
  if (amount === null) {
    amount = parseAmount(words[words.length - 1]);
    rest = words.slice(0, -1);
  }
  if (amount === null) return null;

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
  const amount = params.get('amount');
  if (amount && parseAmount(amount) !== null) draft.amount = amount;
  const description = params.get('description')?.trim();
  if (description) draft.description = description.slice(0, 500);
  const type = params.get('type');
  if (type === 'EXPENSE' || type === 'INCOME') draft.type = type;
  return draft;
}
