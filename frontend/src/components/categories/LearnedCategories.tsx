import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { fetchLearnedCategories, type LearnedCategory } from '@/api/learnedCategories';
import { useCategories } from '@/hooks/useTransactionFormOptions';
import { getCategoryTreeOptionLabel, toCategoryTreeOptions, type CategoryLike } from '@/lib/categoryUtils';
import {
  errorMessage,
  MAX_RULES,
  postCategoryRule,
  useCategoryRules,
  validateRuleInput,
} from './CategoryRulesManager';

function ruleKey(l: LearnedCategory) {
  return `${l.type}|${l.merchant}`;
}

/**
 * Turn one learned merchant into a keyword rule. The keyword and the category start
 * filled in from what was learned, and both can be changed: a rule is also the way to
 * correct a guess. Only categories of the merchant's type are offered, since a rule
 * applies its category to rows of that type. A deleted category starts unselected.
 */
function MakeRule({ learned, targetUserId, onDone }: {
  learned: LearnedCategory;
  targetUserId?: string;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const { data: rules = [] } = useCategoryRules(targetUserId);
  const { data: allCategories = [] } = useCategories();
  const categories = (allCategories as CategoryLike[]).filter((c) => c.type === learned.type);
  const [keyword, setKeyword] = useState(learned.keyword);
  const [categoryId, setCategoryId] = useState(learned.categoryName ? learned.categoryId : '');
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => postCategoryRule({ matchType: 'KEYWORD', pattern: keyword, categoryId }, targetUserId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['category-rules'] });
      onDone();
    },
    onError: (err) => setError(errorMessage(err, 'Could not save rule')),
  });

  function save() {
    const problem = rules.length >= MAX_RULES
      ? `You can have at most ${MAX_RULES} auto-categorization rules`
      : validateRuleInput('KEYWORD', keyword, rules) ?? (categoryId ? null : 'Pick a category for the rule');
    if (problem) {
      setError(problem);
      return;
    }
    mutation.mutate();
  }

  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted-foreground" htmlFor={`kw-${ruleKey(learned)}`}>
          Descriptions containing
        </label>
        <Input
          id={`kw-${ruleKey(learned)}`}
          className="h-8 w-40 text-sm"
          value={keyword}
          onChange={(e) => { setKeyword(e.target.value); setError(null); }}
        />
        <label className="text-xs text-muted-foreground" htmlFor={`cat-${ruleKey(learned)}`}>go to</label>
        <select
          id={`cat-${ruleKey(learned)}`}
          value={categoryId}
          onChange={(e) => { setCategoryId(e.target.value); setError(null); }}
          className="h-8 rounded-md border bg-background px-2 text-sm"
        >
          <option value="">Category</option>
          {toCategoryTreeOptions(categories).map(({ category: c, depth }) => (
            <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
          ))}
        </select>
        <Button size="sm" disabled={mutation.isPending} onClick={save}>
          {mutation.isPending ? 'Saving…' : 'Save rule'}
        </Button>
        <Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={onDone}>Cancel</Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/**
 * What merchant memory has learned: each merchant, the category its past transactions
 * settle on, and how clearly. Read-only, because it is derived from the transactions
 * themselves; a rule (which always wins) is the way to pin one down.
 */
export function LearnedCategories({ targetUserId }: { targetUserId?: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['learned-categories', targetUserId],
    queryFn: () => fetchLearnedCategories(targetUserId),
  });
  const [making, setMaking] = useState<string | null>(null);
  // The import result links to #learned; the router doesn't scroll to a hash by itself.
  const { hash } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (hash === '#learned') ref.current?.scrollIntoView?.({ block: 'start' });
  }, [hash, data]);

  return (
    <div ref={ref} className="space-y-2">
      <p className="text-xs text-muted-foreground">
        When an imported transaction matches no rule, it takes the category you have mostly given the same
        merchant before. Rules always win. To change what is learned here, recategorize those transactions,
        or make a rule.
      </p>
      {isLoading && <p className="text-xs text-muted-foreground">Loading…</p>}
      {isError && <p className="text-xs text-destructive">Could not load learned categories.</p>}
      {data && data.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Nothing learned yet. Categorize a few transactions and their merchants will show up here.
        </p>
      )}
      {data && data.length > 0 && (
        <ul aria-label="Learned categories" className="divide-y divide-border rounded-lg border border-border">
          {data.map((l) => (
            <li key={ruleKey(l)} className="p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium break-all">{l.merchant}</p>
                  <p className="text-xs text-muted-foreground">
                    {l.categoryName ?? 'A deleted category'} · {l.count} of {l.total} past{' '}
                    {l.type === 'INCOME' ? 'credits' : 'payments'}
                  </p>
                </div>
                {making !== ruleKey(l) && (
                  <Button size="sm" variant="outline" onClick={() => setMaking(ruleKey(l))}>Make a rule</Button>
                )}
              </div>
              {making === ruleKey(l) && (
                <MakeRule learned={l} targetUserId={targetUserId} onDone={() => setMaking(null)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
