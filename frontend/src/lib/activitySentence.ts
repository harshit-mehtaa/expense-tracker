import { formatINR } from '@/lib/indianFormat';
import type { ActivityEntry, ActivityKind } from '@/api/activity';

/**
 * "What happened" for one Activity entry, built from the structured fields the server
 * sends (never from stored text). Amounts go through formatINR, so Hide amounts masks
 * them here as everywhere else.
 */

export const KIND_LABEL: Record<ActivityKind, string> = {
  CHANGE: 'Change',
  IMPORT: 'Import',
  EXPORT: 'Export',
  ACCESS: 'Access',
  SECURITY: 'Security',
  BACKUP: 'Backup',
  AUTOMATIC: 'Automatic',
};

const NOUN: Record<string, string> = {
  Asset: 'asset',
  BankAccount: 'account',
  BankStatementImport: 'import',
  Budget: 'budget',
  CapitalGainEntry: 'capital gain',
  Category: 'category',
  CategoryRule: 'category rule',
  Document: 'document',
  ExchangeRate: 'exchange rate',
  FixedDeposit: 'fixed deposit',
  ForeignAssetDisclosure: 'foreign asset',
  GoldHolding: 'gold holding',
  HousePropertyDetail: 'house property',
  InsurancePolicy: 'insurance policy',
  Investment: 'investment',
  Loan: 'loan',
  Nomination: 'nomination',
  LoanPrepayment: 'loan prepayment',
  LoanRateChange: 'rate change',
  OtherSourceIncome: 'other income',
  RealEstate: 'property',
  RecurringDeposit: 'recurring deposit',
  RecurringRule: 'recurring rule',
  SIP: 'SIP',
  SIPTransaction: 'SIP instalment',
  Subscription: 'subscription',
  TaxProfile: 'tax profile',
  Transaction: 'transaction',
  User: 'member',
  Will: 'will',
};

const money = (v: string) => formatINR(Number(v));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const possessive = (name: string | null) => (name ? `${name}'s account` : 'an account');

function noun(e: ActivityEntry): string {
  return NOUN[e.entityType] ?? e.entityType;
}

/** "Zomato", or "a loan prepayment" when the record has no name. */
function thing(e: ActivityEntry): string {
  if (e.entityType === 'Budget' && e.subject) return `the ${e.subject} budget`;
  return e.subject ?? `a ${noun(e)}`;
}

function withAmount(text: string, e: ActivityEntry): string {
  return e.amount !== null ? `${text} · ${money(e.amount)}` : text;
}

const rate = (v: string) => `${Number(v).toFixed(2)}%`;
/** "2026-12-01" → "01/12/2026", from the string itself: no time zone can move the day. */
const day = (v: string) => v.split('-').reverse().join('/');

function rateChange(e: ActivityEntry): string {
  const { fromRate, toRate, effectiveFrom, status } = e.detail;
  const loan = e.subject ?? 'a loan';
  const to = toRate !== undefined ? ` to ${rate(toRate)}` : '';
  const from = effectiveFrom !== undefined ? ` from ${day(effectiveFrom)}` : '';
  if (status === 'PENDING') return `Scheduled a rate change on ${loan}${to}${from}`;
  if (status === 'CANCELLED' || e.action === 'DELETE') return `Cancelled the rate change on ${loan}${to}${from}`;
  if (status === 'FAILED') return `Could not apply the rate change on ${loan}${to}`;
  if (fromRate !== undefined && toRate !== undefined) return `Changed the rate on ${loan} from ${rate(fromRate)} to ${rate(toRate)}`;
  return `Changed the rate on ${loan}${to}`;
}

function security(e: ActivityEntry): string | null {
  switch (e.action) {
    case 'SIGN_IN':
      return e.detail.newDevice ? 'Signed in from a new device' : 'Signed in';
    case 'SIGN_IN_FAILED':
      if (e.detail.reason === 'UNKNOWN_ACCOUNT') return 'Failed sign-in to an account that does not exist';
      if (e.detail.reason === 'DEACTIVATED') return `Refused a sign-in to ${possessive(e.subject)}: it is deactivated`;
      return `Failed sign-in to ${possessive(e.subject)}: wrong password`;
    case 'SIGN_OUT':
      return 'Signed out';
    case 'PASSWORD_CHANGED':
      return 'Changed their password';
    case 'SESSION_REPLAY':
      return `Signed ${e.subject ?? 'a member'} out everywhere: an old sign-in token was reused`;
    default:
      return null;
  }
}

export function describeActivity(e: ActivityEntry): string {
  const signIn = security(e);
  if (signIn) return signIn;

  if (e.entityType === 'BankStatementImport') {
    const file = e.subject ?? 'a statement';
    if (e.action === 'DELETE') {
      return e.detail.removed !== undefined ? `Undid the import of ${file} · ${plural(e.detail.removed, 'row')} removed` : `Undid the import of ${file}`;
    }
    const imported = e.detail.imported ?? e.detail.rows ?? 0;
    const dupes = e.detail.duplicates ? ` · ${plural(e.detail.duplicates, 'duplicate')} skipped` : '';
    return `Imported ${plural(imported, 'row')} from ${file}${dupes}`;
  }

  // Never the nominees' names: the log says which holding, not who receives it.
  if (e.entityType === 'Nomination') {
    const on = `the nominee on ${e.subject ?? 'a holding'}`;
    if (e.action === 'CREATE') return `Recorded ${on}`;
    if (e.action === 'DELETE') return `Cleared ${on}`;
    return `Changed ${on}`;
  }
  if (e.entityType === 'LoanRateChange') return rateChange(e);
  if (e.entityType === 'Will') return `Updated ${e.subject ? `${e.subject}'s` : "a member's"} will record`;

  switch (e.action) {
    case 'EXPORT':
      if (e.entityType === 'DatabaseBackup') return 'Downloaded a full backup';
      if (e.entityType === 'ActivityLog') return `Exported the activity log (${plural(e.detail.rows ?? 0, 'entry', 'entries')})`;
      return `Exported ${plural(e.detail.rows ?? 0, 'transaction')} as CSV`;
    case 'GENERATE':
      return `Recorded ${plural(e.detail.generated ?? 0, 'recurring transaction')}`;
    case 'RESET_PASSWORD':
      return `Reset ${e.subject ? `${e.subject}'s` : "a member's"} password`;
    case 'RECONCILE':
      return `Reconciled ${thing(e)}`;
    case 'SET_OPENING_BALANCE':
      return `Set the opening balance of ${thing(e)}`;
    case 'CREATE':
      if (e.entityType === 'User') return `Added ${e.subject ?? 'someone'} as a member`;
      return withAmount(`Added ${thing(e)}`, e);
    case 'UPDATE':
      if (e.previousAmount !== null && e.amount !== null) {
        return `Changed ${thing(e)} from ${money(e.previousAmount)} to ${money(e.amount)}`;
      }
      return `Edited ${thing(e)}`;
    case 'DELETE':
      return withAmount(`Deleted ${thing(e)}`, e);
    default: {
      const verb = e.action.charAt(0) + e.action.slice(1).toLowerCase().replace(/_/g, ' ');
      return `${verb}: ${noun(e)}${e.subject ? ` ${e.subject}` : ''}`;
    }
  }
}
