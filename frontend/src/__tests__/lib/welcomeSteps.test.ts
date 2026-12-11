import { describe, it, expect } from 'vitest';
import { currentWelcomeStep, isNewFamily, welcomeSteps, type WelcomeInput } from '@/lib/welcomeSteps';

describe('isNewFamily', () => {
  it('is new with only the cash wallet and no transactions', () => {
    expect(isNewFamily([{ isCashAccount: true, isActive: true }], false)).toBe(true);
    expect(isNewFamily([], false)).toBe(true);
  });

  it('is not new once there is a real account, or any transaction', () => {
    expect(isNewFamily([{ isCashAccount: false, isActive: true }], false)).toBe(false);
    expect(isNewFamily([{ isCashAccount: true }], true)).toBe(false);
  });

  it('ignores a closed account', () => {
    expect(isNewFamily([{ isCashAccount: false, isActive: false }], false)).toBe(true);
  });
});

const BASE: WelcomeInput = {
  mustChangePassword: false,
  bankAccountCount: 0,
  memberCount: 1,
  expenseCategoryNames: ['Groceries', 'Subscriptions', 'Rent'],
  importCount: 0,
  hasTransactions: false,
};

describe('welcomeSteps', () => {
  it('lists the five steps in order, each with where it leads', () => {
    expect(welcomeSteps(BASE).map((s) => [s.id, s.href])).toEqual([
      ['password', '/change-password'],
      ['account', '/accounts'],
      ['family', '/settings?tab=members'],
      ['categories', '/settings?tab=categories'],
      ['import', '/transactions?tab=import'],
    ]);
  });

  it('marks each step done from real data', () => {
    const done = (input: Partial<WelcomeInput>) =>
      Object.fromEntries(welcomeSteps({ ...BASE, ...input }).map((s) => [s.id, s.done]));
    expect(done({})).toEqual({ password: true, account: false, family: false, categories: false, import: false });
    expect(done({ mustChangePassword: true }).password).toBe(false);
    expect(done({ bankAccountCount: 1 }).account).toBe(true);
    expect(done({ memberCount: 2 }).family).toBe(true);
    expect(done({ importCount: 1 }).import).toBe(true);
    expect(done({ hasTransactions: true }).import).toBe(true);
  });

  it('never ticks categories by itself: nothing records a review', () => {
    expect(welcomeSteps({ ...BASE, bankAccountCount: 3, memberCount: 4, importCount: 2 }).find((s) => s.id === 'categories')!.done).toBe(false);
  });

  it('names the family’s own categories, with a plain line when there are too few', () => {
    expect(welcomeSteps(BASE)[3].detail).toBe('You start with 3, like Groceries and Subscriptions. Rename, merge or add your own.');
    expect(welcomeSteps({ ...BASE, expenseCategoryNames: [] })[3].detail).toMatch(/before your first import/);
  });
});

describe('currentWelcomeStep', () => {
  it('is the first step not done, or null when all are', () => {
    expect(currentWelcomeStep(welcomeSteps(BASE))!.id).toBe('account');
    const all = welcomeSteps(BASE).map((s) => ({ ...s, done: true }));
    expect(currentWelcomeStep(all)).toBeNull();
  });
});
