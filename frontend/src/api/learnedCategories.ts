import api from '@/lib/api';

/** One row of GET /category-rules/learned (merchantMemoryService.listLearnedCategories). */
export interface LearnedCategory {
  type: 'INCOME' | 'EXPENSE';
  merchant: string;
  categoryId: string;
  categoryName: string | null;
  /** Past rows of this merchant in that category, and in total. */
  count: number;
  total: number;
  /** A starting keyword for turning this into a rule. */
  keyword: string;
}

export async function fetchLearnedCategories(targetUserId?: string): Promise<LearnedCategory[]> {
  const res = await api.get<{ data: LearnedCategory[] }>('/category-rules/learned', {
    params: targetUserId ? { targetUserId } : {},
  });
  return res.data.data;
}
