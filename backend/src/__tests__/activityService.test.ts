/**
 * activityService: turns audit rows into Activity entries. The audit snapshots hold whole
 * records (account numbers, PAN, notes), so the mapper is a whitelist: these tests pin
 * that only named fields leave, that a member sees only their own entries, and that the
 * JSON columns never do.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

vi.mock('../config/prisma', () => {
  const prisma = {
    auditLog: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
    user: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    bankStatementImport: { findMany: vi.fn() },
  };
  return { default: prisma, prisma };
});

import { prisma } from '../config/prisma';
import {
  listActivity,
  activityAlerts,
  listActivityForExport,
  buildActivityCsv,
  ACTIVITY_EXPORT_LIMIT,
} from '../services/activityService';

const db = prisma as unknown as {
  auditLog: { findMany: ReturnType<typeof vi.fn>; count: ReturnType<typeof vi.fn>; groupBy: ReturnType<typeof vi.fn> };
  user: { findMany: ReturnType<typeof vi.fn> };
  category: { findMany: ReturnType<typeof vi.fn> };
  bankStatementImport: { findMany: ReturnType<typeof vi.fn> };
};

const ADMIN = { userId: 'admin-1', role: 'ADMIN' };
const MEMBER = { userId: 'member-1', role: 'MEMBER' };
const AT = new Date('2026-12-10T09:30:00.000Z');

function auditRow(over: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    createdAt: AT,
    performedByUserId: 'admin-1',
    performedBy: { id: 'admin-1', name: 'Asha', colorTag: '#f00' },
    action: 'CREATE',
    entityType: 'Transaction',
    entityId: 'tx-1',
    kind: 'CHANGE',
    subjectUserId: 'admin-1',
    deviceLabel: 'Chrome · Windows',
    ipPrefix: null,
    oldValueJson: null,
    newValueJson: { userId: 'admin-1', description: 'Zomato', amount: '1180.00', accountNumber: '50100012345678' },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.auditLog.findMany.mockResolvedValue([auditRow()]);
  db.auditLog.count.mockResolvedValue(1);
  db.user.findMany.mockResolvedValue([]);
  db.category.findMany.mockResolvedValue([]);
  db.bankStatementImport.findMany.mockResolvedValue([]);
});

const one = async (row: Record<string, unknown>, requester = ADMIN) => {
  db.auditLog.findMany.mockResolvedValue([auditRow(row)]);
  return (await listActivity(requester, { page: 1, limit: 50 })).rows[0];
};

describe('listActivity — scope and filters', () => {
  it('shows an admin everything', async () => {
    await listActivity(ADMIN, { page: 1, limit: 50 });
    expect(db.auditLog.findMany.mock.calls[0][0].where).toEqual({});
  });

  it('shows a member what they did and what was done to them', async () => {
    await listActivity(MEMBER, { page: 1, limit: 50 });
    expect(db.auditLog.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ performedByUserId: 'member-1' }, { subjectUserId: 'member-1' }],
    });
  });

  it('keeps a member to their own rows when they filter by kind', async () => {
    await listActivity(MEMBER, { kind: 'CHANGE', page: 1, limit: 50 });
    expect(db.auditLog.findMany.mock.calls[0][0].where).toEqual({
      kind: 'CHANGE',
      OR: [{ performedByUserId: 'member-1' }, { subjectUserId: 'member-1' }],
    });
  });

  it('refuses, rather than show everything, when the requester has no id', async () => {
    const nobody = { userId: '', role: 'MEMBER' };
    await expect(listActivity(nobody, { page: 1, limit: 50 })).rejects.toThrow(/requester/i);
    await expect(activityAlerts(nobody)).rejects.toThrow(/requester/i);
    expect(db.auditLog.findMany).not.toHaveBeenCalled();
    expect(db.auditLog.groupBy).not.toHaveBeenCalled();
  });

  it('filters by kind and start date, newest first, paged', async () => {
    const since = new Date('2026-12-01T00:00:00.000Z');
    await listActivity(ADMIN, { kind: 'SECURITY', since, page: 3, limit: 20 });
    const args = db.auditLog.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ kind: 'SECURITY', createdAt: { gte: since } });
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(args).toMatchObject({ skip: 40, take: 20 });
    expect(db.auditLog.count).toHaveBeenCalledWith({ where: args.where });
  });

  it('returns the total and the page it was asked for', async () => {
    db.auditLog.count.mockResolvedValue(73);
    expect(await listActivity(ADMIN, { page: 2, limit: 50 })).toMatchObject({ total: 73, page: 2, limit: 50 });
  });
});

describe('listActivity — what an entry carries', () => {
  it('names a nomination by its holding, never by who was nominated', async () => {
    const e = await one({
      entityType: 'Nomination', entityId: 'nom-1',
      newValueJson: { userId: 'member-1', holdingLabel: 'SBI savings', status: 'SET', nominees: [{ name: 'Ananya', sharePercent: '100.00' }] },
    });
    expect(e).toMatchObject({ entityType: 'Nomination', subject: 'SBI savings' });
    expect(JSON.stringify(e)).not.toContain('Ananya');
  });

  it('names a will by the member it belongs to, and keeps where it is kept out', async () => {
    db.user.findMany.mockResolvedValue([{ id: 'member-1', name: 'Ravi' }]);
    const e = await one({
      entityType: 'Will', entityId: 'member-1',
      newValueJson: { userId: 'member-1', madeOn: '2024-03-01T00:00:00.000Z', location: 'Bank locker 12' },
    });
    expect(e).toMatchObject({ entityType: 'Will', subject: 'Ravi' });
    expect(JSON.stringify(e)).not.toContain('locker');
  });

  it('maps a transaction: who, kind, label, amount as a decimal string, device', async () => {
    expect(await one({})).toEqual({
      id: 'a1',
      at: AT.toISOString(),
      who: { id: 'admin-1', name: 'Asha', colorTag: '#f00' },
      kind: 'CHANGE',
      action: 'CREATE',
      entityType: 'Transaction',
      subject: 'Zomato',
      amount: '1180',
      previousAmount: null,
      detail: {},
      device: 'Chrome · Windows',
      ipPrefix: null,
    });
  });

  it('never sends the snapshots, or anything in them outside the whitelist', async () => {
    const out = JSON.stringify(await listActivity(ADMIN, { page: 1, limit: 50 }));
    expect(out).not.toContain('50100012345678');
    expect(out).not.toContain('newValueJson');
    expect(out).not.toContain('oldValueJson');
  });

  it('shows the old amount when an update changed it', async () => {
    const row = await one({
      action: 'UPDATE',
      entityType: 'Budget',
      oldValueJson: { userId: 'u', categoryId: 'cat-1', amount: '8000' },
      newValueJson: { userId: 'u', categoryId: 'cat-1', amount: '10000.00' },
    });
    expect(row).toMatchObject({ amount: '10000', previousAmount: '8000' });
  });

  it('names a budget by its category, looked up once per page', async () => {
    db.category.findMany.mockResolvedValue([{ id: 'cat-1', name: 'Shopping' }]);
    const row = await one({ entityType: 'Budget', newValueJson: { userId: 'u', categoryId: 'cat-1', amount: '5000' } });
    expect(row.subject).toBe('Shopping');
    expect(db.category.findMany).toHaveBeenCalledWith({ where: { id: { in: ['cat-1'] } }, select: { id: true, name: true } });
  });

  it('labels a deleted record from its old snapshot', async () => {
    const row = await one({ action: 'DELETE', newValueJson: null, oldValueJson: { userId: 'u', description: 'Rent', amount: 25000 } });
    expect(row).toMatchObject({ subject: 'Rent', amount: '25000', previousAmount: null });
  });

  it('names the account a sign-in was about, and never an email', async () => {
    db.user.findMany.mockResolvedValue([{ id: 'member-1', name: 'Priya' }]);
    const row = await one({
      action: 'SIGN_IN_FAILED', entityType: 'User', entityId: 'member-1', kind: 'SECURITY',
      performedByUserId: null, performedBy: null, newValueJson: { reason: 'WRONG_PASSWORD' }, ipPrefix: '49.36.12.•',
    });
    expect(row).toMatchObject({ who: null, subject: 'Priya', detail: { reason: 'WRONG_PASSWORD' }, ipPrefix: '49.36.12.•' });
    expect(db.user.findMany).toHaveBeenCalledWith({ where: { id: { in: ['member-1'] } }, select: { id: true, name: true } });
  });

  it('leaves an unknown account unnamed, without looking it up', async () => {
    const row = await one({ action: 'SIGN_IN_FAILED', entityType: 'User', entityId: 'unknown', performedBy: null, newValueJson: { reason: 'UNKNOWN_ACCOUNT' } });
    expect(row.subject).toBeNull();
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it('hides the address from a member', async () => {
    const row = await one({ action: 'SIGN_IN', entityType: 'User', entityId: 'member-1', ipPrefix: '49.36.12.•', performedByUserId: 'member-1' }, MEMBER);
    expect(row.ipPrefix).toBeNull();
  });

  it('carries import counts', async () => {
    const row = await one({
      kind: 'IMPORT', entityType: 'BankStatementImport',
      newValueJson: { userId: 'u', filename: 'hdfc-nov.csv', rowCount: 142, importedCount: 127, duplicatesSkipped: 15 },
    });
    expect(row).toMatchObject({ subject: 'hdfc-nov.csv', detail: { rows: 142, imported: 127, duplicates: 15 } });
  });

  it('names an undone import by its file, looked up from the import', async () => {
    db.bankStatementImport.findMany.mockResolvedValue([{ id: 'imp-1', filename: 'hdfc-nov.pdf' }]);
    const row = await one({ kind: 'IMPORT', action: 'DELETE', entityType: 'BankStatementImport', entityId: 'imp-1', newValueJson: { removed: 12, userId: 'u' } });
    expect(row).toMatchObject({ subject: 'hdfc-nov.pdf', detail: { removed: 12 } });
    expect(db.bankStatementImport.findMany).toHaveBeenCalledWith({ where: { id: { in: ['imp-1'] } }, select: { id: true, filename: true } });
  });

  it('does not look up an import whose snapshot already names its file', async () => {
    await one({ kind: 'IMPORT', entityType: 'BankStatementImport', newValueJson: { filename: 'a.csv' } });
    expect((await one({ kind: 'IMPORT', entityType: 'BankStatementImport', newValueJson: null, oldValueJson: { filename: 'b.csv' } })).subject).toBe('b.csv');
    expect(db.bankStatementImport.findMany).not.toHaveBeenCalled();
  });

  it('passes only known detail values: a strange reason or a negative count is dropped', async () => {
    const row = await one({ newValueJson: { reason: '<script>', rows: -1, generated: 2.5, newDevice: 'yes', removed: 3 } });
    expect(row.detail).toEqual({ removed: 3 });
  });

  it('shortens a very long label', async () => {
    const row = await one({ newValueJson: { description: 'x'.repeat(500) } });
    expect(row.subject).toHaveLength(120);
  });

  it('drops an amount that is not a number', async () => {
    expect((await one({ newValueJson: { description: 'A', amount: 'lots' } })).amount).toBeNull();
    expect((await one({ newValueJson: { description: 'A', amount: { a: 1 } } })).amount).toBeNull();
  });

  it.each([
    ['DatabaseBackup', 'backup-2026-12-10.sql', { bytes: 2048 }, 'backup-2026-12-10.sql'],
    ['ExchangeRate', 'x', { fromCurrency: 'USD', toCurrency: 'INR' }, 'USD → INR'],
    ['Loan', 'x', { lenderName: 'SBI', principalAmount: '500000' }, 'SBI'],
    ['SIP', 'x', { fundName: 'Parag Parikh Flexi Cap', monthlyAmount: '5000' }, 'Parag Parikh Flexi Cap'],
    ['Category', 'x', { name: 'Groceries' }, 'Groceries'],
    ['Unheard', 'x', { name: 'Whatever' }, null],
  ])('labels %s', async (entityType, entityId, snap, label) => {
    expect((await one({ entityType, entityId, newValueJson: snap })).subject).toBe(label);
  });

  it('reads a decimal amount stored as a Prisma Decimal-like string with many places exactly', async () => {
    const row = await one({ newValueJson: { description: 'A', amount: new Prisma.Decimal('0.10').plus('0.20').toString() } });
    expect(row.amount).toBe('0.3');
  });
});

describe('listActivity — loan rate changes and prepayments', () => {
  const change = {
    id: 'rc-1', loanId: 'loan-1', userId: 'admin-1', lenderName: 'SBI', oldRate: '8.5', newRate: '8.75',
    effectiveFrom: '2026-12-01T00:00:00.000Z', oldEmi: '42850', status: 'APPLIED', feeTransactionId: 'tx-9',
  };

  it('names a rate change by its lender and passes only the rates, the day and the state', async () => {
    const row = await one({ entityType: 'LoanRateChange', entityId: 'rc-1', newValueJson: change });
    expect(row).toMatchObject({ subject: 'SBI', amount: null });
    expect(row.detail).toEqual({ fromRate: '8.5', toRate: '8.75', effectiveFrom: '2026-12-01', status: 'APPLIED' });
  });

  it('reads a cancelled one from the old snapshot, and drops a pending one\'s missing old rate', async () => {
    const row = await one({
      action: 'DELETE', entityType: 'LoanRateChange', entityId: 'rc-1', newValueJson: null,
      oldValueJson: { ...change, oldRate: null, status: 'CANCELLED' },
    });
    expect(row.detail).toEqual({ toRate: '8.75', effectiveFrom: '2026-12-01', status: 'CANCELLED' });
  });

  it('drops an unknown state or a date that is not one', async () => {
    const row = await one({ entityType: 'LoanRateChange', newValueJson: { ...change, status: '<b>', effectiveFrom: 'soon', newRate: 'x' } });
    expect(row.detail).toEqual({ fromRate: '8.5' });
  });

  it('a rate change on an old row with no snapshot carries nothing', async () => {
    const row = await one({ entityType: 'LoanRateChange', newValueJson: null, oldValueJson: null });
    expect(row).toMatchObject({ subject: null, detail: {} });
  });

  it('names a prepayment by its lender', async () => {
    const row = await one({ entityType: 'LoanPrepayment', newValueJson: { amount: '100000', lenderName: 'HDFC Bank', userId: 'admin-1' } });
    expect(row).toMatchObject({ subject: 'HDFC Bank', amount: '100000' });
  });
});

describe('listActivity — partial and odd snapshots', () => {
  it('shows no old amount when an update left the amount alone, or the old one is unreadable', async () => {
    const same = await one({ action: 'UPDATE', oldValueJson: { amount: '500.00' }, newValueJson: { description: 'A', amount: '500' } });
    expect(same.previousAmount).toBeNull();
    const unreadable = await one({ action: 'UPDATE', oldValueJson: { amount: 'n/a' }, newValueJson: { description: 'A', amount: '500' } });
    expect(unreadable.previousAmount).toBeNull();
    const noneNow = await one({ action: 'UPDATE', oldValueJson: { amount: '400' }, newValueJson: { description: 'A' } });
    expect(noneNow.previousAmount).toBeNull();
  });

  it('leaves a label out when the snapshot lacks it, is blank, or is not an object', async () => {
    expect((await one({ entityType: 'ExchangeRate', newValueJson: { fromCurrency: 'USD' } })).subject).toBeNull();
    expect((await one({ entityType: 'Budget', newValueJson: { amount: '10' } })).subject).toBeNull();
    expect((await one({ newValueJson: { description: '   ' } })).subject).toBeNull();
    expect((await one({ newValueJson: ['not', 'a', 'record'] })).subject).toBeNull();
  });

  it('says a sign-in came from a new device', async () => {
    const row = await one({ action: 'SIGN_IN', entityType: 'User', entityId: 'member-1', newValueJson: { newDevice: true } });
    expect(row.detail).toEqual({ newDevice: true });
  });

  it('names a deleted budget from its old snapshot, and none when it has no snapshot at all', async () => {
    db.category.findMany.mockResolvedValue([{ id: 'cat-1', name: 'Fuel' }]);
    expect((await one({ entityType: 'Budget', action: 'DELETE', newValueJson: null, oldValueJson: { categoryId: 'cat-1', amount: '1' } })).subject).toBe('Fuel');
    expect((await one({ entityType: 'Budget', action: 'DELETE', newValueJson: null, oldValueJson: null })).subject).toBeNull();
  });

  it('leaves a name out when the account or category no longer exists', async () => {
    expect((await one({ entityType: 'User', entityId: 'gone', newValueJson: null })).subject).toBeNull();
    expect((await one({ entityType: 'Budget', newValueJson: { categoryId: 'gone', amount: '1' } })).subject).toBeNull();
  });
});

describe('activityAlerts', () => {
  it('counts failed sign-ins of the last 7 days by account, newest first, in the database', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    vi.useFakeTimers({ now });
    db.auditLog.groupBy.mockResolvedValue([
      { entityId: 'member-1', _count: { _all: 2 }, _max: { createdAt: new Date('2026-12-11T10:00:00.000Z') } },
      { entityId: 'unknown', _count: { _all: 1 }, _max: { createdAt: new Date('2026-12-09T10:00:00.000Z') } },
    ]);
    db.user.findMany.mockResolvedValue([{ id: 'member-1', name: 'Priya' }]);

    const out = await activityAlerts(ADMIN);
    const args = db.auditLog.groupBy.mock.calls[0][0];
    // kind leads, so the (kind, createdAt) index serves it; no row cap to undercount.
    expect(args.where).toEqual({
      kind: 'SECURITY',
      action: 'SIGN_IN_FAILED',
      createdAt: { gte: new Date('2026-12-04T12:00:00.000Z') },
    });
    expect(args).toMatchObject({ by: ['entityId'], _count: { _all: true }, _max: { createdAt: true } });
    expect(args.take).toBeUndefined();
    expect(db.auditLog.findMany).not.toHaveBeenCalled();
    expect(out).toEqual({
      total: 3,
      accounts: [
        { userId: 'member-1', name: 'Priya', count: 2, lastAt: '2026-12-11T10:00:00.000Z' },
        { userId: null, name: null, count: 1, lastAt: '2026-12-09T10:00:00.000Z' },
      ],
    });
    vi.useRealTimers();
  });

  it('lists the most recent account first, whatever order the groups come back in', async () => {
    db.auditLog.groupBy.mockResolvedValue([
      { entityId: 'old', _count: { _all: 5 }, _max: { createdAt: new Date('2026-12-05T00:00:00.000Z') } },
      { entityId: 'new', _count: { _all: 1 }, _max: { createdAt: new Date('2026-12-10T00:00:00.000Z') } },
    ]);
    const out = await activityAlerts(ADMIN);
    expect(out.accounts.map((a) => a.userId)).toEqual(['new', 'old']);
  });

  it('still lists a group that came back without a latest time, dated at the window start', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    vi.useFakeTimers({ now });
    db.auditLog.groupBy.mockResolvedValue([{ entityId: 'unknown', _count: { _all: 1 }, _max: { createdAt: null } }]);
    const out = await activityAlerts(ADMIN);
    expect(out.accounts).toEqual([{ userId: null, name: null, count: 1, lastAt: '2026-12-04T12:00:00.000Z' }]);
    vi.useRealTimers();
  });

  it("shows a member only their own account's failures", async () => {
    db.auditLog.groupBy.mockResolvedValue([]);
    expect(await activityAlerts(MEMBER)).toEqual({ total: 0, accounts: [] });
    expect(db.auditLog.groupBy.mock.calls[0][0].where).toMatchObject({ subjectUserId: 'member-1' });
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});

describe('export', () => {
  it('reads at most the export limit, in the same scope and filters', async () => {
    await listActivityForExport(MEMBER, { kind: 'CHANGE' });
    const args = db.auditLog.findMany.mock.calls[0][0];
    expect(args.take).toBe(ACTIVITY_EXPORT_LIMIT);
    expect(args.skip).toBe(0);
    expect(args.where).toEqual({ kind: 'CHANGE', OR: [{ performedByUserId: 'member-1' }, { subjectUserId: 'member-1' }] });
  });

  it('writes a CSV with unmasked amounts, defused text, and the address column for admins only', async () => {
    db.auditLog.findMany.mockResolvedValue([auditRow({ newValueJson: { description: '=cmd', amount: '1180' }, ipPrefix: '1.2.3.•' })]);
    const rows = await listActivityForExport(ADMIN, {});
    const admin = buildActivityCsv(rows, true).split('\r\n');
    expect(admin[0]).toBe('When,Who,Kind,Action,Item type,Item,Amount,Previous amount,Details,Device,Address');
    expect(admin[1]).toBe(`${AT.toISOString()},"Asha","CHANGE","CREATE","Transaction","'=cmd",1180,,"","Chrome · Windows","1.2.3.•"`);
    const member = buildActivityCsv(rows, false).split('\r\n');
    expect(member[0]).not.toContain('Address');
  });

  it('writes the previous amount of an update', async () => {
    db.auditLog.findMany.mockResolvedValue([auditRow({ action: 'UPDATE', oldValueJson: { amount: '8000' }, newValueJson: { description: 'Rent', amount: '9000' } })]);
    const line = buildActivityCsv(await listActivityForExport(ADMIN, {}), false).split('\r\n')[1];
    expect(line).toContain(',9000,8000,');
  });

  it('writes details as key=value pairs and "System" for an entry with no performer', async () => {
    db.auditLog.findMany.mockResolvedValue([auditRow({ performedBy: null, performedByUserId: null, kind: 'AUTOMATIC', entityType: 'RecurringRule', action: 'GENERATE', newValueJson: { userId: 'u', generated: 3 } })]);
    const line = buildActivityCsv(await listActivityForExport(ADMIN, {}), false).split('\r\n')[1];
    expect(line).toContain('"System"');
    expect(line).toContain('"generated=3"');
  });
});
