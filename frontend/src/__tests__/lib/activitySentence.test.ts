import { describe, it, expect, afterEach } from 'vitest';
import { describeActivity, KIND_LABEL } from '@/lib/activitySentence';
import { setAmountsHidden } from '@/lib/indianFormat';
import type { ActivityEntry } from '@/api/activity';

function entry(over: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: 'a1', at: '2026-12-10T09:30:00.000Z', who: null, kind: 'CHANGE', action: 'CREATE',
    entityType: 'Transaction', subject: null, amount: null, previousAmount: null, detail: {},
    device: null, ipPrefix: null, ...over,
  };
}

afterEach(() => setAmountsHidden(false));

describe('describeActivity', () => {
  it.each<[string, Partial<ActivityEntry>, string]>([
    ['an added transaction', { subject: 'Zomato', amount: '1180' }, 'Added Zomato · ₹1,180.00'],
    ['an added record with no name', { entityType: 'LoanPrepayment', amount: '50000' }, 'Added a loan prepayment · ₹50,000.00'],
    ['a changed budget', { action: 'UPDATE', entityType: 'Budget', subject: 'Shopping', amount: '10000', previousAmount: '8000' }, 'Changed the Shopping budget from ₹8,000.00 to ₹10,000.00'],
    ['a changed amount', { action: 'UPDATE', subject: 'Rent', amount: '26000', previousAmount: '25000' }, 'Changed Rent from ₹25,000.00 to ₹26,000.00'],
    ['an edit that kept the amount', { action: 'UPDATE', subject: 'Rent', amount: '25000' }, 'Edited Rent'],
    ['a deletion', { action: 'DELETE', subject: 'Swiggy', amount: '320.5' }, 'Deleted Swiggy · ₹320.50'],
    ['an import', { kind: 'IMPORT', entityType: 'BankStatementImport', subject: 'HDFC_Nov.csv', detail: { rows: 142, imported: 127, duplicates: 15 } }, 'Imported 127 rows from HDFC_Nov.csv · 15 duplicates skipped'],
    ['an import with no duplicates', { kind: 'IMPORT', entityType: 'BankStatementImport', subject: 'a.csv', detail: { imported: 1, duplicates: 0 } }, 'Imported 1 row from a.csv'],
    ['an undone import', { kind: 'IMPORT', action: 'DELETE', entityType: 'BankStatementImport', subject: 'a.csv', detail: { removed: 12 } }, 'Undid the import of a.csv · 12 rows removed'],
    ['a transactions export', { kind: 'EXPORT', action: 'EXPORT', detail: { rows: 310 } }, 'Exported 310 transactions as CSV'],
    ['an activity export', { kind: 'EXPORT', action: 'EXPORT', entityType: 'ActivityLog', detail: { rows: 40 } }, 'Exported the activity log (40 entries)'],
    ['a backup download', { kind: 'BACKUP', action: 'EXPORT', entityType: 'DatabaseBackup', subject: 'b.sql' }, 'Downloaded a full backup'],
    ['the scheduler', { kind: 'AUTOMATIC', action: 'GENERATE', entityType: 'RecurringRule', detail: { generated: 3 } }, 'Recorded 3 recurring transactions'],
    ['a rate change applied now', { entityType: 'LoanRateChange', subject: 'SBI', detail: { fromRate: '8.5', toRate: '8.75', effectiveFrom: '2026-12-01', status: 'APPLIED' } }, 'Changed the rate on SBI from 8.50% to 8.75%'],
    ['a scheduled rate change', { entityType: 'LoanRateChange', subject: 'SBI', detail: { toRate: '9', effectiveFrom: '2027-01-01', status: 'PENDING' } }, 'Scheduled a rate change on SBI to 9.00% from 01/01/2027'],
    ['a scheduled one taking effect', { kind: 'AUTOMATIC', action: 'UPDATE', entityType: 'LoanRateChange', subject: 'SBI', detail: { fromRate: '8.75', toRate: '9', status: 'APPLIED' } }, 'Changed the rate on SBI from 8.75% to 9.00%'],
    ['a scheduled one that could not apply', { kind: 'AUTOMATIC', action: 'UPDATE', entityType: 'LoanRateChange', subject: 'SBI', detail: { toRate: '14', status: 'FAILED' } }, 'Could not apply the rate change on SBI to 14.00%'],
    ['a cancelled rate change', { action: 'DELETE', entityType: 'LoanRateChange', subject: 'SBI', detail: { toRate: '9', effectiveFrom: '2027-01-01', status: 'CANCELLED' } }, 'Cancelled the rate change on SBI to 9.00% from 01/01/2027'],
    ['a rate change with nothing kept', { entityType: 'LoanRateChange' }, 'Changed the rate on a loan'],
    ['a rate change with only the new rate', { entityType: 'LoanRateChange', subject: 'SBI', detail: { toRate: '9' } }, 'Changed the rate on SBI to 9.00%'],
    ['a deleted rate change with no state', { action: 'DELETE', entityType: 'LoanRateChange', subject: 'SBI' }, 'Cancelled the rate change on SBI'],
    ['a sign-in', { kind: 'SECURITY', action: 'SIGN_IN', entityType: 'User', subject: 'Priya' }, 'Signed in'],
    ['a sign-in on a new device', { kind: 'SECURITY', action: 'SIGN_IN', entityType: 'User', detail: { newDevice: true } }, 'Signed in from a new device'],
    ['a wrong password', { kind: 'SECURITY', action: 'SIGN_IN_FAILED', entityType: 'User', subject: 'Priya', detail: { reason: 'WRONG_PASSWORD' } }, "Failed sign-in to Priya's account: wrong password"],
    ['an unknown account', { kind: 'SECURITY', action: 'SIGN_IN_FAILED', entityType: 'User', detail: { reason: 'UNKNOWN_ACCOUNT' } }, 'Failed sign-in to an account that does not exist'],
    ['a deactivated account', { kind: 'SECURITY', action: 'SIGN_IN_FAILED', entityType: 'User', subject: 'Papa', detail: { reason: 'DEACTIVATED' } }, "Refused a sign-in to Papa's account: it is deactivated"],
    ['a sign-out', { kind: 'SECURITY', action: 'SIGN_OUT', entityType: 'User' }, 'Signed out'],
    ['a password change', { kind: 'SECURITY', action: 'PASSWORD_CHANGED', entityType: 'User' }, 'Changed their password'],
    ['a replay', { kind: 'SECURITY', action: 'SESSION_REPLAY', entityType: 'User', subject: 'Priya' }, 'Signed Priya out everywhere: an old sign-in token was reused'],
    ['a password reset', { kind: 'ACCESS', action: 'RESET_PASSWORD', entityType: 'User', subject: 'Papa' }, "Reset Papa's password"],
    ['a new member', { kind: 'ACCESS', entityType: 'User', subject: 'Nani' }, 'Added Nani as a member'],
    ['a reconciliation', { action: 'RECONCILE', entityType: 'BankAccount', subject: 'HDFC' }, 'Reconciled HDFC'],
    ['an opening balance', { action: 'SET_OPENING_BALANCE', entityType: 'BankAccount', subject: 'HDFC' }, 'Set the opening balance of HDFC'],
    ['an unknown action', { action: 'ARCHIVE', entityType: 'Subscription', subject: 'Netflix' }, 'Archive: subscription Netflix'],
    ['a recorded nominee', { entityType: 'Nomination', subject: 'HDFC savings' }, 'Recorded the nominee on HDFC savings'],
    ['a changed nominee', { action: 'UPDATE', entityType: 'Nomination', subject: 'EPF' }, 'Changed the nominee on EPF'],
    ['a cleared nominee', { action: 'DELETE', entityType: 'Nomination', subject: 'EPF' }, 'Cleared the nominee on EPF'],
    ['a nominee on a removed holding', { action: 'UPDATE', entityType: 'Nomination' }, 'Changed the nominee on a holding'],
    ['a will record', { action: 'UPDATE', entityType: 'Will', subject: 'Papa' }, "Updated Papa's will record"],
    ['a will record of someone removed', { action: 'UPDATE', entityType: 'Will' }, "Updated a member's will record"],
  ])('describes %s', (_name, over, text) => {
    expect(describeActivity(entry(over))).toBe(text);
  });

  it('hides amounts when amounts are hidden', () => {
    setAmountsHidden(true);
    const text = describeActivity(entry({ action: 'UPDATE', entityType: 'Budget', subject: 'Shopping', amount: '10000', previousAmount: '8000' }));
    expect(text).not.toMatch(/\d/);
    expect(text).toContain('••••');
  });

  it('labels every kind', () => {
    expect(Object.keys(KIND_LABEL)).toEqual(['CHANGE', 'IMPORT', 'EXPORT', 'ACCESS', 'SECURITY', 'BACKUP', 'AUTOMATIC']);
  });
});
