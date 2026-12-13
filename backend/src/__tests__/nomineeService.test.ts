/**
 * Unit tests for nomineeService: what the Nominees tab lists, for whom, and how a
 * nomination is saved. Prisma is mocked; the queries' scope is asserted on their args.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const model = () => ({ findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() });
  const mockPrisma = {
    user: model(),
    bankAccount: model(),
    fixedDeposit: model(),
    recurringDeposit: model(),
    investment: model(),
    goldHolding: model(),
    realEstate: model(),
    insurancePolicy: model(),
    asset: model(),
    exchangeRate: model(),
    nomination: { ...model(), findUnique: vi.fn(), create: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
    nominee: { deleteMany: vi.fn(), createMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { default: mockPrisma, prisma: mockPrisma };
});

import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import {
  listNominees, saveNomination, clearNomination, saveWill, parseTarget,
} from '../services/nomineeService';

type Fn = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Fn>> & { $transaction: Fn };

const ADMIN = { userId: 'admin-1', role: 'ADMIN' };
const MEMBER = { userId: 'member-1', role: 'MEMBER' };
const ASHA = { id: 'admin-1', name: 'Asha', colorTag: '#f00' };
const RAVI = { id: 'member-1', name: 'Ravi', colorTag: null };

const nominationRow = (over: Record<string, unknown> = {}) => ({
  id: 'nom-1',
  status: 'SET',
  needsUpdateReason: null,
  nominatedOn: null,
  nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '100.00' }],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of ['bankAccount', 'fixedDeposit', 'recurringDeposit', 'investment', 'goldHolding',
    'realEstate', 'insurancePolicy', 'asset', 'exchangeRate', 'nomination']) {
    db[m].findMany.mockResolvedValue([]);
  }
  db.user.findMany.mockResolvedValue([{ ...ASHA, willMadeOn: null, willLocation: null }]);
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
});

const lines = async (requester = ADMIN, viewUserId?: string) => (await listNominees(requester, viewUserId)).lines;

describe('listNominees — what is listed', () => {
  it('lists a savings account with its nominee, value and holder', async () => {
    db.bankAccount.findMany.mockResolvedValue([{
      id: 'ba-1', bankName: 'HDFC', accountType: 'SAVINGS', accountNumberLast4: '4021',
      currentBalance: '684210.00', user: ASHA, nomination: nominationRow(),
    }]);
    expect(await lines()).toEqual([{
      key: 'BANK_ACCOUNT:ba-1', kind: 'BANK_ACCOUNT', targetId: 'ba-1', section: 'BANK', holdingType: 'SAVINGS',
      label: 'HDFC savings', detail: '••4021', holder: ASHA, value: 684210, cover: null,
      ownSharePercent: null, status: 'SET', isDefault: false, needsUpdateReason: null, nominatedOn: null,
      nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '100.00' }], canEdit: true,
    }]);
  });

  it('asks only for accounts that take a nominee: active, not cash or cards', async () => {
    await lines();
    const where = db.bankAccount.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ isActive: true, user: { deletedAt: null } });
    expect(where.accountType.in).toEqual(['SAVINGS', 'CURRENT', 'SALARY', 'NRE', 'NRO', 'PPF', 'EPF', 'DEMAT']);
  });

  it('calls a holding with no nomination Missing', async () => {
    db.recurringDeposit.findMany.mockResolvedValue([{
      id: 'rd-1', bankName: 'SBI', totalDeposited: '70000', user: ASHA, nomination: null,
    }]);
    expect(await lines()).toMatchObject([{ label: 'SBI recurring deposit', value: 70000, status: 'MISSING', isDefault: true, nominees: [] }]);
  });

  it('values an active FD at what it is worth today, as net worth does', async () => {
    db.fixedDeposit.findMany.mockResolvedValue([{
      id: 'fd-1', bankName: 'SBI', principalAmount: '1000000', interestRate: '7', interestPayoutType: 'QUARTERLY',
      startDate: new Date('2025-01-01'), maturityDate: new Date('2027-01-01'), maturityAmount: '1150000',
      user: ASHA, nomination: null,
    }]);
    expect(await lines()).toMatchObject([{ label: 'SBI fixed deposit', value: 1000000, section: 'BANK' }]);
    expect(db.fixedDeposit.findMany.mock.calls[0][0].where).toMatchObject({ status: 'ACTIVE' });
    expect(db.recurringDeposit.findMany.mock.calls[0][0].where).toMatchObject({ status: 'ACTIVE' });
  });

  it('lists EPF, PPF and NPS one line each, and groups funds and stocks per holder', async () => {
    db.investment.findMany.mockResolvedValue([
      { id: 'i1', type: 'EPF', name: 'UAN 4417', unitsOrQuantity: 1, currentPricePerUnit: 2429998, currency: 'INR', user: ASHA, nomination: nominationRow({ status: 'NEEDS_UPDATE', needsUpdateReason: 'Made before marriage' }) },
      { id: 'i2', type: 'MUTUAL_FUND', name: 'Flexi cap', unitsOrQuantity: 100, currentPricePerUnit: 50, currency: 'INR', user: ASHA, nomination: null },
      { id: 'i3', type: 'ELSS', name: 'Tax saver', unitsOrQuantity: 10, currentPricePerUnit: 50, currency: 'INR', user: ASHA, nomination: null },
      { id: 'i4', type: 'STOCKS_FOREIGN', name: 'VTI', unitsOrQuantity: 2, currentPricePerUnit: 100, currency: 'USD', user: ASHA, nomination: null },
    ]);
    db.exchangeRate.findMany.mockResolvedValue([{ fromCurrency: 'USD', rate: '83' }]);
    db.nomination.findMany.mockResolvedValue([{ ...nominationRow({ id: 'g1' }), userId: 'admin-1', investmentGroup: 'MUTUAL_FUNDS' }]);

    const out = await lines();
    expect(out.map((l) => [l.key, l.label, l.detail, l.value, l.status, l.holdingType])).toEqual([
      ['INVESTMENT:i1', 'EPF', 'UAN 4417', 2429998, 'NEEDS_UPDATE', 'EPF'],
      ['INVESTMENT_GROUP:admin-1.MUTUAL_FUNDS', 'Mutual funds', '2 funds', 5500, 'SET', 'MUTUAL_FUNDS'],
      ['INVESTMENT_GROUP:admin-1.FOREIGN_BROKERAGE', 'Foreign brokerage', '1 holding', 16600, 'MISSING', 'FOREIGN_BROKERAGE'],
    ]);
    expect(out[0].needsUpdateReason).toBe('Made before marriage');
  });

  it('values a holding with no price at nothing rather than guessing', async () => {
    db.investment.findMany.mockResolvedValue([
      { id: 'i9', type: 'BONDS', name: 'New bond', unitsOrQuantity: 5, purchasePricePerUnit: 1000, currentPricePerUnit: 0, currency: 'INR', user: ASHA, nomination: null },
    ]);
    expect(await lines()).toMatchObject([{ label: 'New bond', value: 0 }]);
  });

  it('names other investments by their own name, and shows when a nomination was made', async () => {
    db.investment.findMany.mockResolvedValue([
      { id: 'i9', type: 'BONDS', name: 'REC 54EC', unitsOrQuantity: 1, currentPricePerUnit: 50000, currency: 'INR', user: ASHA,
        nomination: nominationRow({ nominatedOn: new Date('2016-04-01T00:00:00.000Z') }) },
    ]);
    expect(await lines()).toMatchObject([{ label: 'REC 54EC', detail: null, nominatedOn: '2016-04-01T00:00:00.000Z' }]);
  });

  it('folds a PPF or demat account into the investment line that already stands for it', async () => {
    db.bankAccount.findMany.mockResolvedValue([
      { id: 'ba-ppf', bankName: 'SBI', accountType: 'PPF', accountNumberLast4: '0921', currentBalance: '1', user: ASHA, nomination: null },
      { id: 'ba-demat', bankName: 'Zerodha', accountType: 'DEMAT', accountNumberLast4: null, currentBalance: '0', user: ASHA, nomination: null },
      { id: 'ba-epf', bankName: 'EPFO', accountType: 'EPF', accountNumberLast4: null, currentBalance: '5', user: RAVI, nomination: null },
    ]);
    db.investment.findMany.mockResolvedValue([
      { id: 'i1', type: 'PPF', name: 'SBI PPF', unitsOrQuantity: 1, currentPricePerUnit: 10, currency: 'INR', user: ASHA, nomination: null },
      { id: 'i2', type: 'STOCKS_INDIA', name: 'INFY', unitsOrQuantity: 1, currentPricePerUnit: 10, currency: 'INR', user: ASHA, nomination: null },
    ]);
    const out = await lines();
    // Ravi's EPF account has no EPF investment to fold into, so it stays, under Investments.
    expect(out.map((l) => [l.key, l.section])).toEqual([
      ['BANK_ACCOUNT:ba-epf', 'INVESTMENTS'],
      ['INVESTMENT:i1', 'INVESTMENTS'],
      ['INVESTMENT_GROUP:admin-1.DEMAT', 'INVESTMENTS'],
    ]);
  });

  it('keeps a nominee recorded on a folded PPF or demat account, on the line that stands for it', async () => {
    db.bankAccount.findMany.mockResolvedValue([
      { id: 'ba-ppf', bankName: 'SBI', accountType: 'PPF', accountNumberLast4: '0921', currentBalance: '1', user: ASHA, nomination: nominationRow({ id: 'n-ppf' }) },
      { id: 'ba-demat', bankName: 'Zerodha', accountType: 'DEMAT', accountNumberLast4: null, currentBalance: '0', user: ASHA, nomination: nominationRow({ id: 'n-demat' }) },
      { id: 'ba-epf', bankName: 'EPFO', accountType: 'EPF', accountNumberLast4: null, currentBalance: '0', user: ASHA, nomination: nominationRow({ id: 'n-epf' }) },
    ]);
    db.investment.findMany.mockResolvedValue([
      { id: 'i1', type: 'PPF', name: 'SBI PPF', unitsOrQuantity: 1, currentPricePerUnit: 10, currency: 'INR', user: ASHA, nomination: null },
      { id: 'i2', type: 'STOCKS_INDIA', name: 'INFY', unitsOrQuantity: 1, currentPricePerUnit: 10, currency: 'INR', user: ASHA, nomination: null },
      // An investment's own nomination wins over its account's.
      { id: 'i3', type: 'EPF', name: 'UAN', unitsOrQuantity: 1, currentPricePerUnit: 10, currency: 'INR', user: ASHA,
        nomination: nominationRow({ id: 'n-i3', status: 'NOT_APPLICABLE', nominees: [] }) },
    ]);
    const out = await lines();
    expect(out.map((l) => [l.key, l.holdingType, l.status, l.value])).toEqual([
      ['BANK_ACCOUNT:ba-ppf', 'PPF', 'SET', 10],
      ['INVESTMENT:i3', 'EPF', 'NOT_APPLICABLE', 10],
      ['BANK_ACCOUNT:ba-demat', 'DEMAT', 'SET', 10],
    ]);
    // Edits go to the record that holds the nominee, under the investment's own name.
    expect(out[0]).toMatchObject({ kind: 'BANK_ACCOUNT', targetId: 'ba-ppf', label: 'PPF', section: 'INVESTMENTS' });
    expect(out[2]).toMatchObject({ label: 'Demat account', detail: '1 holding' });
  });

  it('lists sovereign gold bonds by weight, and only unsold ones', async () => {
    db.goldHolding.findMany.mockResolvedValue([{
      id: 'g1', quantityGrams: '54', currentPricePerGram: '15054.22', user: ASHA, nomination: null,
    }]);
    expect(await lines()).toMatchObject([{ kind: 'GOLD_HOLDING', label: 'Sovereign gold bonds', detail: '54 g', section: 'INVESTMENTS', holdingType: null }]);
    expect(db.goldHolding.findMany.mock.calls[0][0].where).toMatchObject({ type: 'SGB', soldAt: null });
  });

  it('lists life cover and any policy that already names a nominee; never an ended one', async () => {
    db.insurancePolicy.findMany.mockResolvedValue([{
      id: 'p1', policyType: 'TERM_LIFE', policyName: 'Term life', providerName: 'HDFC Life', policyNumber: 'TL-5521',
      sumAssured: '20000000', user: ASHA, nomination: null,
    }]);
    expect(await lines()).toMatchObject([{ kind: 'INSURANCE_POLICY', section: 'INSURANCE', label: 'Term life', detail: 'HDFC Life · ••5521', value: null, cover: 20000000 }]);
    const where = db.insurancePolicy.findMany.mock.calls[0][0].where;
    expect(where.AND).toEqual([
      { OR: [{ endDate: null }, { endDate: { gte: expect.any(Date) } }] },
      { OR: [{ policyType: { in: ['TERM_LIFE', 'ENDOWMENT', 'ULIP', 'WHOLE_LIFE', 'PERSONAL_ACCIDENT'] } }, { nomination: { isNot: null } }] },
    ]);
  });

  it('files property under will or law unless a nomination is recorded', async () => {
    db.realEstate.findMany.mockResolvedValue([
      { id: 're-1', propertyName: 'Flat 1502', location: 'Pune', currentValue: '14800000', userId: 'admin-1', user: ASHA, owners: [], nomination: null },
      { id: 're-2', propertyName: 'Society flat', location: 'Mumbai', currentValue: '9000000', userId: 'admin-1', user: ASHA, owners: [], nomination: nominationRow() },
    ]);
    expect((await lines()).map((l) => [l.status, l.isDefault])).toEqual([['NOT_APPLICABLE', true], ['SET', false]]);
    expect(db.realEstate.findMany.mock.calls[0][0].where).toMatchObject({ soldAt: null });
  });

  it('lists unsold vehicles', async () => {
    db.asset.findMany.mockResolvedValue([{
      id: 'a1', name: 'Car', registrationNumber: 'MH12AB4417', value: '640000', user: ASHA, nomination: null,
    }]);
    expect(await lines()).toMatchObject([{ kind: 'ASSET', section: 'PROPERTY', label: 'Car', detail: 'MH12AB4417', value: 640000 }]);
    expect(db.asset.findMany.mock.calls[0][0].where).toMatchObject({ assetType: 'VEHICLE', soldAt: null });
  });
});

describe('listNominees — who sees what', () => {
  it('shows an admin every member, and lets them edit every line', async () => {
    db.bankAccount.findMany.mockResolvedValue([{
      id: 'ba-1', bankName: 'SBI', accountType: 'SAVINGS', accountNumberLast4: null, currentBalance: '1', user: RAVI, nomination: null,
    }]);
    const out = await lines(ADMIN);
    expect(db.bankAccount.findMany.mock.calls[0][0].where.userId).toBeUndefined();
    expect(out[0]).toMatchObject({ holder: RAVI, canEdit: true });
  });

  it('narrows an admin to the member picked in the sidebar', async () => {
    await lines(ADMIN, 'member-1');
    expect(db.bankAccount.findMany.mock.calls[0][0].where.userId).toBe('member-1');
    expect(db.nomination.findMany.mock.calls[0][0].where).toMatchObject({ userId: 'member-1' });
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({ id: 'member-1' });
    // Same members as the holdings: a deactivated member's holdings come with their will.
    expect(db.user.findMany.mock.calls[0][0].where).not.toHaveProperty('isActive');
  });

  it('gives a member only their own holdings, will and group nominations', async () => {
    await listNominees(MEMBER);
    for (const m of ['bankAccount', 'fixedDeposit', 'recurringDeposit', 'investment', 'goldHolding', 'insurancePolicy', 'asset']) {
      expect(db[m].findMany.mock.calls[0][0].where.userId).toBe('member-1');
    }
    expect(db.nomination.findMany.mock.calls[0][0].where).toMatchObject({ userId: 'member-1' });
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({ id: 'member-1' });
  });

  it('shows a co-owner their share of a property, read-only', async () => {
    db.realEstate.findMany.mockResolvedValue([{
      id: 're-1', propertyName: 'Flat', location: 'Pune', currentValue: '10000000', userId: 'admin-1', user: ASHA,
      owners: [{ userId: 'admin-1', sharePercent: '50' }, { userId: 'member-1', sharePercent: '50' }],
      nomination: nominationRow({ nominatedOn: new Date('2016-04-01T00:00:00.000Z') }),
    }]);
    const out = await lines(MEMBER);
    // The owner's nominees are theirs to know: a co-owner sees the status only.
    expect(out[0]).toMatchObject({ status: 'SET', nominees: [], nominatedOn: null, needsUpdateReason: null });
    expect(db.realEstate.findMany.mock.calls[0][0].where.OR).toEqual([{ userId: 'member-1' }, { owners: { some: { userId: 'member-1' } } }]);
    expect(out[0]).toMatchObject({ holder: ASHA, value: 5000000, ownSharePercent: 50, canEdit: false });
  });
});

describe('listNominees — summary and wills', () => {
  it('counts covered, missing (with their worth) and needs-update lines; property by law is left out', async () => {
    db.bankAccount.findMany.mockResolvedValue([
      { id: 'b1', bankName: 'A', accountType: 'SAVINGS', accountNumberLast4: null, currentBalance: '100', user: ASHA, nomination: nominationRow() },
      { id: 'b2', bankName: 'B', accountType: 'SAVINGS', accountNumberLast4: null, currentBalance: '250.50', user: ASHA, nomination: null },
      { id: 'b3', bankName: 'C', accountType: 'SALARY', accountNumberLast4: null, currentBalance: '50', user: ASHA, nomination: null },
      { id: 'b4', bankName: 'D', accountType: 'SAVINGS', accountNumberLast4: null, currentBalance: '1', user: ASHA, nomination: nominationRow({ status: 'NEEDS_UPDATE', needsUpdateReason: 'Old' }) },
      // Overdrawn: missing, but nothing to pass on, so it adds nothing to the worth.
      { id: 'b5', bankName: 'E', accountType: 'SAVINGS', accountNumberLast4: null, currentBalance: '-1000', user: ASHA, nomination: null },
    ]);
    db.realEstate.findMany.mockResolvedValue([
      { id: 're-1', propertyName: 'Flat', location: 'Pune', currentValue: '1', userId: 'admin-1', user: ASHA, owners: [], nomination: null },
    ]);
    const { summary } = await listNominees(ADMIN);
    expect(summary).toEqual({ covered: 1, total: 5, missing: 3, missingValue: 300.5, needsUpdate: 1, firstNeedsUpdateReason: 'Old' });
  });

  it('lists each member\'s will as recorded, editable by an admin', async () => {
    db.user.findMany.mockResolvedValue([
      { ...ASHA, willMadeOn: new Date('2024-03-01T00:00:00.000Z'), willLocation: 'Bank locker' },
      { ...RAVI, willMadeOn: null, willLocation: null },
    ]);
    const { wills } = await listNominees(ADMIN);
    expect(wills).toEqual([
      { user: ASHA, madeOn: '2024-03-01T00:00:00.000Z', location: 'Bank locker', canEdit: true },
      { user: RAVI, madeOn: null, location: null, canEdit: true },
    ]);
    expect(db.user.findMany.mock.calls[0][0].where).toEqual({ deletedAt: null });
  });

  it('refuses, rather than show everything, when the requester has no id', async () => {
    await expect(listNominees({ userId: '', role: 'MEMBER' })).rejects.toThrow(/requester/i);
    expect(db.bankAccount.findMany).not.toHaveBeenCalled();
  });
});

describe('parseTarget', () => {
  it('reads a holding and a group key', () => {
    expect(parseTarget('FIXED_DEPOSIT', 'fd-1')).toEqual({ kind: 'FIXED_DEPOSIT', id: 'fd-1' });
    expect(parseTarget('INVESTMENT_GROUP', 'u1.DEMAT')).toEqual({ kind: 'INVESTMENT_GROUP', userId: 'u1', group: 'DEMAT' });
  });

  it('rejects an unknown kind or a malformed group', () => {
    expect(() => parseTarget('LOAN', 'x')).toThrow(AppError);
    expect(() => parseTarget('INVESTMENT_GROUP', 'u1')).toThrow(AppError);
    expect(() => parseTarget('INVESTMENT_GROUP', 'u1.GOLD')).toThrow(AppError);
  });
});

describe('saveNomination', () => {
  const body = {
    status: 'SET' as const,
    nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '50' }, { name: 'Papa', relation: null, sharePercent: '50' }],
    needsUpdateReason: null,
    nominatedOn: null,
  };

  beforeEach(() => {
    db.bankAccount.findFirst.mockResolvedValue({ id: 'ba-1', userId: 'member-1', bankName: 'SBI', accountType: 'SAVINGS', accountNumberLast4: '1188' });
    db.nomination.findUnique.mockResolvedValue(null);
    db.nomination.create.mockResolvedValue({ id: 'nom-new' });
    db.nomination.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...nominationRow({ id: 'nom-new' }) });
  });

  it('records the nominees in order and returns before/after snapshots naming the holder and holding', async () => {
    const out = await saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, body);
    expect(db.nomination.create).toHaveBeenCalledWith({
      data: { status: 'SET', needsUpdateReason: null, nominatedOn: null, bankAccountId: 'ba-1' },
    });
    expect(db.nominee.deleteMany).toHaveBeenCalledWith({ where: { nominationId: 'nom-new' } });
    expect(db.nominee.createMany).toHaveBeenCalledWith({ data: [
      { nominationId: 'nom-new', name: 'Ananya', relation: 'Spouse', sharePercent: '50', position: 0 },
      { nominationId: 'nom-new', name: 'Papa', relation: null, sharePercent: '50', position: 1 },
    ] });
    expect(out).toMatchObject({
      id: 'nom-new',
      before: null,
      after: { userId: 'member-1', holdingLabel: 'SBI savings', status: 'SET' },
    });
  });

  it('updates an existing nomination in place', async () => {
    db.nomination.findUnique.mockReset();
    db.nomination.findUnique
      .mockResolvedValueOnce({ id: 'nom-1', ...nominationRow() })
      .mockResolvedValueOnce({ id: 'nom-1', ...nominationRow({ status: 'NOT_APPLICABLE', nominees: [] }) });
    const out = await saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, { status: 'NOT_APPLICABLE', nominees: [], needsUpdateReason: null, nominatedOn: null });
    expect(db.nomination.update).toHaveBeenCalledWith({
      where: { id: 'nom-1' },
      data: { status: 'NOT_APPLICABLE', needsUpdateReason: null, nominatedOn: null },
    });
    expect(db.nomination.create).not.toHaveBeenCalled();
    expect(db.nominee.createMany).not.toHaveBeenCalled();
    expect(out.before).toMatchObject({ status: 'SET' });
  });

  it('lets a member save their own holding, and hides others\' holdings from them', async () => {
    await expect(saveNomination(MEMBER, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, body)).resolves.toBeDefined();
    db.bankAccount.findFirst.mockResolvedValue({ id: 'ba-2', userId: 'admin-1', bankName: 'HDFC', accountType: 'SAVINGS', accountNumberLast4: null });
    await expect(saveNomination(MEMBER, { kind: 'BANK_ACCOUNT', id: 'ba-2' }, body)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('answers 404 for a holding that does not exist or no longer takes a nominee', async () => {
    db.bankAccount.findFirst.mockResolvedValue(null);
    await expect(saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'nope' }, body)).rejects.toMatchObject({ statusCode: 404 });
    expect(db.bankAccount.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'nope', isActive: true, user: { deletedAt: null } });
  });

  it('lets only the recorded owner of a co-owned property edit it', async () => {
    db.realEstate.findFirst.mockResolvedValue({ id: 're-1', userId: 'admin-1', propertyName: 'Flat' });
    await expect(saveNomination(MEMBER, { kind: 'REAL_ESTATE', id: 're-1' }, body)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('saves a group nomination on the holder named in its key', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'member-1', name: 'Ravi Mehta' });
    db.investment.findFirst.mockResolvedValue({ id: 'i2' });
    const out = await saveNomination(MEMBER, { kind: 'INVESTMENT_GROUP', userId: 'member-1', group: 'DEMAT' }, body);
    // Whose demat account, for the activity log.
    expect(out.after.holdingLabel).toBe('Demat account · Ravi');
    expect(db.investment.findFirst.mock.calls[0][0].where).toEqual({ userId: 'member-1', type: { in: ['STOCKS_INDIA', 'GOLD_ETF'] } });
    expect(db.nomination.findUnique.mock.calls[0][0]).toMatchObject({ where: { userId_investmentGroup: { userId: 'member-1', investmentGroup: 'DEMAT' } } });
    expect(db.nomination.create.mock.calls[0][0].data).toMatchObject({ userId: 'member-1', investmentGroup: 'DEMAT' });
    await expect(saveNomination(MEMBER, { kind: 'INVESTMENT_GROUP', userId: 'admin-1', group: 'DEMAT' }, body)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('lets an admin save a member\'s mutual-fund group nomination', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'member-1', name: 'Ravi Mehta' });
    db.investment.findFirst.mockResolvedValue({ id: 'mf-1' });
    const out = await saveNomination(ADMIN, { kind: 'INVESTMENT_GROUP', userId: 'member-1', group: 'MUTUAL_FUNDS' }, body);
    expect(out.after.holdingLabel).toBe('Mutual funds · Ravi');
    expect(db.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'member-1', deletedAt: null });
    expect(db.investment.findFirst.mock.calls[0][0].where.userId).toBe('member-1');
    expect(db.investment.findFirst.mock.calls[0][0].where.type.in).toContain('MUTUAL_FUND');
    expect(db.nomination.create.mock.calls[0][0].data).toMatchObject({ userId: 'member-1', investmentGroup: 'MUTUAL_FUNDS' });
  });

  it('answers 404 for a group whose holder has left, or who holds nothing of that kind', async () => {
    db.user.findFirst.mockResolvedValue(null);
    await expect(saveNomination(ADMIN, { kind: 'INVESTMENT_GROUP', userId: 'gone', group: 'DEMAT' }, body)).rejects.toMatchObject({ statusCode: 404 });
    db.user.findFirst.mockResolvedValue({ id: 'member-1', name: 'Ravi' });
    db.investment.findFirst.mockResolvedValue(null);
    await expect(saveNomination(ADMIN, { kind: 'INVESTMENT_GROUP', userId: 'member-1', group: 'FOREIGN_BROKERAGE' }, body)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('refuses a fund or stock on its own: those are nominated per group', async () => {
    db.investment.findFirst.mockResolvedValue({ id: 'i2', userId: 'member-1', type: 'MUTUAL_FUND', name: 'Flexi cap' });
    await expect(saveNomination(ADMIN, { kind: 'INVESTMENT', id: 'i2' }, body)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('answers 409, not a crash, when someone else created it at the same moment', async () => {
    db.nomination.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: 'x' }));
    await expect(saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, body)).rejects.toMatchObject({ statusCode: 409 });
    db.nomination.findUnique.mockReset();
    db.nomination.findUnique.mockResolvedValue(null);
    db.nomination.create.mockRejectedValue(new Error('db down'));
    await expect(saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, body)).rejects.toThrow('db down');
  });

  it('keeps a trimmed reason only for Needs update, with the date it was made', async () => {
    db.nomination.findUnique.mockReset();
    db.nomination.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(nominationRow({
      status: 'NEEDS_UPDATE', needsUpdateReason: 'Before marriage', nominatedOn: new Date('2016-04-01T00:00:00.000Z'),
    }));
    const out = await saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, {
      ...body, status: 'NEEDS_UPDATE', needsUpdateReason: '  Before marriage ', nominatedOn: new Date('2016-04-01T00:00:00.000Z'),
    });
    expect(db.nomination.create.mock.calls[0][0].data).toMatchObject({ needsUpdateReason: 'Before marriage', nominatedOn: new Date('2016-04-01T00:00:00.000Z') });
    expect(out.after).toMatchObject({ nominatedOn: '2016-04-01T00:00:00.000Z' });
  });

  it('refuses more than three nominees', async () => {
    const four = Array.from({ length: 4 }, (_, i) => ({ name: `N${i}`, relation: null, sharePercent: '25' }));
    await expect(saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, { ...body, nominees: four })).rejects.toThrow(/at most 3/i);
  });

  it('names every holding kind in the snapshot', async () => {
    const cases: [string, string, Record<string, unknown>, string][] = [
      ['fixedDeposit', 'FIXED_DEPOSIT', { bankName: 'SBI' }, 'SBI fixed deposit'],
      ['recurringDeposit', 'RECURRING_DEPOSIT', { bankName: 'SBI' }, 'SBI recurring deposit'],
      ['investment', 'INVESTMENT', { type: 'PPF', name: 'SBI PPF' }, 'PPF'],
      ['goldHolding', 'GOLD_HOLDING', {}, 'Sovereign gold bonds'],
      ['realEstate', 'REAL_ESTATE', { propertyName: 'Flat 1502' }, 'Flat 1502'],
      ['insurancePolicy', 'INSURANCE_POLICY', { policyName: 'Term life' }, 'Term life'],
      ['asset', 'ASSET', { name: 'Car' }, 'Car'],
    ];
    for (const [model, kind, row, label] of cases) {
      db[model].findFirst.mockResolvedValue({ id: 'x', userId: 'member-1', ...row });
      db.nomination.findUnique.mockReset();
      db.nomination.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(nominationRow());
      const out = await saveNomination(ADMIN, { kind, id: 'x' } as never, body);
      expect(out.after).toMatchObject({ holdingLabel: label, userId: 'member-1' });
    }
    // The same holdings the list shows: nothing matured, sold or ended takes a nominee.
    expect(db.fixedDeposit.findFirst.mock.calls[0][0].where).toMatchObject({ status: 'ACTIVE' });
    expect(db.recurringDeposit.findFirst.mock.calls[0][0].where).toMatchObject({ status: 'ACTIVE' });
    expect(db.goldHolding.findFirst.mock.calls[0][0].where).toMatchObject({ type: 'SGB', soldAt: null });
    expect(db.realEstate.findFirst.mock.calls[0][0].where).toMatchObject({ soldAt: null });
    expect(db.insurancePolicy.findFirst.mock.calls[0][0].where.OR).toEqual([{ endDate: null }, { endDate: { gte: expect.any(Date) } }]);
    expect(db.asset.findFirst.mock.calls[0][0].where).toMatchObject({ assetType: 'VEHICLE', soldAt: null });
  });

  it('refuses shares that do not total 100, counting in decimals', async () => {
    const thirds = [
      { name: 'A', relation: null, sharePercent: '33.33' },
      { name: 'B', relation: null, sharePercent: '33.33' },
      { name: 'C', relation: null, sharePercent: '33.34' },
    ];
    await expect(saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, { ...body, nominees: thirds })).resolves.toBeDefined();
    await expect(saveNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' }, {
      ...body, nominees: thirds.map((n) => ({ ...n, sharePercent: '33.33' })),
    })).rejects.toThrow(/100/);
  });

  it('needs a nominee to call it Set, a reason to call it Needs update, and none for Not applicable', async () => {
    const at = { kind: 'BANK_ACCOUNT' as const, id: 'ba-1' };
    await expect(saveNomination(ADMIN, at, { ...body, nominees: [] })).rejects.toThrow(/at least one nominee/i);
    await expect(saveNomination(ADMIN, at, { ...body, status: 'NEEDS_UPDATE' })).rejects.toThrow(/reason/i);
    await expect(saveNomination(ADMIN, at, { ...body, status: 'NOT_APPLICABLE' })).rejects.toThrow(/no nominees/i);
  });
});

describe('clearNomination', () => {
  beforeEach(() => {
    db.nomination.findUnique.mockReset();
    db.bankAccount.findFirst.mockResolvedValue({ id: 'ba-1', userId: 'member-1', bankName: 'SBI', accountType: 'SAVINGS' });
  });

  it('deletes the nomination and returns what it held', async () => {
    db.nomination.findUnique.mockResolvedValue({ id: 'nom-1', ...nominationRow() });
    db.nomination.deleteMany.mockResolvedValue({ count: 1 });
    const out = await clearNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' });
    expect(db.nomination.deleteMany).toHaveBeenCalledWith({ where: { id: 'nom-1' } });
    expect(out).toMatchObject({ id: 'nom-1', before: { holdingLabel: 'SBI savings', userId: 'member-1' } });
  });

  it('is a no-op when there was nothing to clear', async () => {
    db.nomination.findUnique.mockResolvedValue(null);
    expect(await clearNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' })).toBeNull();
    expect(db.nomination.deleteMany).not.toHaveBeenCalled();
  });

  it('is a no-op, not a crash, when another clear got there first', async () => {
    db.nomination.findUnique.mockResolvedValue({ id: 'nom-1', ...nominationRow() });
    db.nomination.deleteMany.mockResolvedValue({ count: 0 });
    expect(await clearNomination(ADMIN, { kind: 'BANK_ACCOUNT', id: 'ba-1' })).toBeNull();
  });
});

describe('saveWill', () => {
  it('records when a member made their will and where it is kept', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'member-1', willMadeOn: null, willLocation: null });
    db.user.update.mockResolvedValue({ id: 'member-1', willMadeOn: new Date('2024-03-01'), willLocation: 'Locker' });
    const out = await saveWill(MEMBER, 'member-1', { madeOn: new Date('2024-03-01'), location: 'Locker' });
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'member-1' },
      data: { willMadeOn: new Date('2024-03-01'), willLocation: 'Locker' },
      select: { id: true, willMadeOn: true, willLocation: true },
    });
    expect(out.before).toEqual({ userId: 'member-1', madeOn: null, location: null });
    expect(out.after).toEqual({ userId: 'member-1', madeOn: '2024-03-01T00:00:00.000Z', location: 'Locker' });
  });

  it('clears a will with nulls', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'member-1', willMadeOn: new Date('2024-03-01'), willLocation: 'Locker' });
    db.user.update.mockResolvedValue({ id: 'member-1', willMadeOn: null, willLocation: null });
    await saveWill(MEMBER, 'member-1', { madeOn: null, location: null });
    expect(db.user.update.mock.calls[0][0].data).toEqual({ willMadeOn: null, willLocation: null });
  });

  it('lets an admin record anyone\'s, a member only their own', async () => {
    db.user.findFirst.mockResolvedValue(null);
    await expect(saveWill(MEMBER, 'admin-1', { madeOn: null, location: null })).rejects.toMatchObject({ statusCode: 404 });
    expect(db.user.update).not.toHaveBeenCalled();
    db.user.findFirst.mockResolvedValue(null);
    await expect(saveWill(ADMIN, 'ghost', { madeOn: null, location: null })).rejects.toMatchObject({ statusCode: 404 });
  });
});
