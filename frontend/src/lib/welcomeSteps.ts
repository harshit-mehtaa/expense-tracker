/**
 * Home's Welcome checklist: when an admin sees it, and which of its five steps are done.
 * Pure, so the rules are tested without rendering the page.
 */

/** Just what the trigger needs from GET /accounts. */
export interface WelcomeAccount {
  isCashAccount?: boolean;
  isActive?: boolean;
}

/**
 * Welcome replaces Home for an ADMIN when the family has nothing in it yet: no bank
 * account besides the cash wallet the server creates for everyone, and no transaction at
 * all (any member, any year). Members never see it; they get their own Home. Anything at
 * all recorded — one account or one transaction — brings back the normal dashboard, so
 * Welcome never hides real figures.
 */
export function isNewFamily(accounts: WelcomeAccount[], hasTransactions: boolean): boolean {
  const realAccounts = accounts.filter((a) => !a.isCashAccount && a.isActive !== false);
  return realAccounts.length === 0 && !hasTransactions;
}

export type WelcomeStepId = 'password' | 'account' | 'family' | 'categories' | 'import';

export interface WelcomeStep {
  id: WelcomeStepId;
  title: string;
  detail: string;
  done: boolean;
  href: string;
  action: string;
}

export interface WelcomeInput {
  mustChangePassword: boolean;
  /** Active bank accounts other than the cash wallet. */
  bankAccountCount: number;
  /** Family members, the admin included. */
  memberCount: number;
  /** Expense categories the family has, and a couple of their names for the step's line. */
  expenseCategoryNames: string[];
  /** Statement imports ever made, undone ones included. */
  importCount: number;
  hasTransactions: boolean;
}

export function welcomeSteps(input: WelcomeInput): WelcomeStep[] {
  const names = input.expenseCategoryNames;
  const categoryDetail = names.length >= 2
    ? `Starts with ${names.length} defaults (e.g. ${names[0]}, ${names[1]}). Rename, merge, or add categories.`
    : 'Rename, merge, or add categories before importing.';
  return [
    {
      id: 'password',
      title: 'Change the default password',
      detail: 'Replace the default setup password.',
      done: !input.mustChangePassword,
      href: '/change-password',
      action: 'Change',
    },
    {
      id: 'account',
      title: 'Add your first bank account',
      detail: 'Add a bank account to track balances and import statements.',
      done: input.bankAccountCount > 0,
      href: '/accounts',
      action: 'Add account',
    },
    {
      id: 'family',
      title: 'Invite your family',
      detail: 'Admins see family-wide data. Members see their own and co-owned assets.',
      done: input.memberCount > 1,
      href: '/settings?tab=members',
      action: 'Invite',
    },
    {
      // Never ticked by itself: nothing records that the categories were looked at.
      id: 'categories',
      title: 'Review categories',
      detail: categoryDetail,
      done: false,
      href: '/settings?tab=categories',
      action: 'Review',
    },
    {
      id: 'import',
      title: 'Import a bank statement',
      detail: 'Upload a CSV or PDF bank statement to import past transactions.',
      done: input.importCount > 0 || input.hasTransactions,
      href: '/transactions?tab=import',
      action: 'Import',
    },
  ];
}

/** The step to do next: the first not done, or null when all are. */
export function currentWelcomeStep(steps: WelcomeStep[]): WelcomeStep | null {
  return steps.find((s) => !s.done) ?? null;
}
