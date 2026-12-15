import { CategoryType } from '@prisma/client';

/**
 * The categories every family starts with. The seed (seed.ts) creates them in the
 * family's database and keeps their icons current; the demo seed (seed-demo.ts) creates
 * them in the demo family's. A module of its own because seed.ts runs on import.
 */
export interface BootstrapCategory {
  name: string;
  type: CategoryType;
  icon: string;
  color: string;
  parentName?: string;
  replaceIcons?: string[];
  replaceColors?: string[];
}

export const BOOTSTRAP_CATEGORIES: BootstrapCategory[] = [
  { name: 'Salary', type: CategoryType.INCOME, icon: '💼', color: '#22c55e' },
  { name: 'Dividend', type: CategoryType.INCOME, icon: '📈', color: '#8b5cf6' },
  { name: 'Medical Reimbursement', type: CategoryType.INCOME, icon: '🏥', color: '#14b8a6' },
  { name: 'Food and Beverages', type: CategoryType.EXPENSE, icon: '🍽️', color: '#ec4899' },
  { name: 'Fruits and Vegies', type: CategoryType.EXPENSE, icon: '🥦', color: '#10b981' },
  { name: 'Groceries', type: CategoryType.EXPENSE, icon: '🛒', color: '#3b82f6' },
  { name: 'Medical', type: CategoryType.EXPENSE, icon: '💊', color: '#14b8a6' },
  { name: 'Restaurants', type: CategoryType.EXPENSE, icon: '🍕', color: '#ef4444' },
  { name: 'Subscriptions', type: CategoryType.EXPENSE, icon: '📺', color: '#8b5cf6' },
  {
    name: 'Netflix',
    type: CategoryType.EXPENSE,
    icon: 'N',
    color: '#e50914',
    parentName: 'Subscriptions',
    replaceIcons: ['🎬'],
    replaceColors: ['#ef4444'],
  },
  {
    name: 'Amazon Prime',
    type: CategoryType.EXPENSE,
    icon: '▶️',
    color: '#00a8e1',
    parentName: 'Subscriptions',
    replaceIcons: ['📦'],
    replaceColors: ['#3b82f6'],
  },
  {
    name: 'Google',
    type: CategoryType.EXPENSE,
    icon: 'G',
    color: '#4285f4',
    parentName: 'Subscriptions',
    replaceColors: ['#22c55e'],
  },
];
