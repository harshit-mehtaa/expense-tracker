import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { FIELD, Field } from '@/components/shared/Field';
import { errorMessage, postCategoryRule, validateRuleInput, type RuleDraft } from '@/components/categories/CategoryRulesManager';
import { COLOR_PRESETS } from '@/lib/categoryColours';
import { getCategoryLabel, sortCategoriesByNameAsc } from '@/lib/categoryUtils';
import { cn } from '@/lib/utils';
import api from '@/lib/api';

type CategoryType = 'EXPENSE' | 'INCOME' | 'ASSET' | 'LIABILITY';
export interface NewCategory { id: string; name: string; type: CategoryType; parentId?: string | null }
type Known = NewCategory & { parent?: Known | null };

const TYPES: ReadonlyArray<{ value: CategoryType; label: string }> = [
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'INCOME', label: 'Income' },
  { value: 'ASSET', label: 'Asset' },
  { value: 'LIABILITY', label: 'Liability' },
];
/** A rule files a transaction, and only spending and income are filed. */
const takesRules = (t: CategoryType) => t === 'EXPENSE' || t === 'INCOME';

/**
 * A new category, shared by the whole family, and optionally a keyword rule that files
 * your own imports under it. The rule needs the category's id, so it is saved second;
 * when only it fails the category already exists, and `onCreated` says why the rule
 * didn't save so the caller can open the category where rules are edited.
 */
export function AddCategoryDialog({ categories, parent, existingRules, onClose, onCreated }: {
  categories: Known[];
  /** Opened from a category's "Add sub-category". */
  parent?: Known;
  /** The signed-in member's rules: a keyword already used can't be used twice. */
  existingRules: RuleDraft[];
  onClose: () => void;
  onCreated: (category: NewCategory, ruleError?: string) => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<CategoryType>(parent?.type ?? 'EXPENSE');
  const [parentId, setParentId] = useState(parent?.id ?? '');
  const [color, setColor] = useState<string>();
  const [keyword, setKeyword] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const inside = sortCategoriesByNameAsc(categories.filter((c) => c.type === type));
  const insideOf = categories.find((c) => c.id === parentId);
  const rules = takesRules(type);

  const errors: Record<string, string> = {};
  if (!name.trim()) errors.name = 'Enter a name';
  else if (name.trim().length > 50) errors.name = 'Keep it to 50 characters';
  if (rules && keyword.trim()) {
    const problem = validateRuleInput('KEYWORD', keyword, existingRules);
    if (problem) errors.keyword = problem;
  }
  const shown = (k: string) => (submitted ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `cat-${k}-error` } : {});

  const save = useMutation({
    mutationFn: async () => {
      const category = await api.post<{ data: NewCategory }>('/categories', {
        name: name.trim(),
        type,
        parentId: parentId || null,
        // None picked: the server styles it from the name.
        ...(color && { color }),
      }).then((r) => r.data.data);
      let ruleError: string | undefined;
      if (rules && keyword.trim()) {
        try {
          await postCategoryRule({ matchType: 'KEYWORD', pattern: keyword.trim(), categoryId: category.id });
        } catch (e) {
          ruleError = errorMessage(e, 'Could not save rule');
        }
      }
      return { category, ruleError };
    },
    onSuccess: ({ category, ruleError }) => onCreated(category, ruleError),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };
  const serverError = save.error ? errorMessage(save.error, 'Could not create category. Try again.') : undefined;

  return (
    <Dialog
      title={insideOf ? `New sub-category of ${insideOf.name}` : 'New category'}
      subtitle="Shared by the whole family"
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        {/* Not while saving: the category would still be created. */}
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Create category</Button>
      </>}
    >
      <div className="grid gap-3.5 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Field id="cat-name" label="Name" required error={shown('name')}>
          <input id="cat-name" className={FIELD} placeholder="e.g. Kids' education" value={name} onChange={(e) => setName(e.target.value)} {...err('name')} />
        </Field>
        <div className="flex flex-col gap-2">
          <span id="cat-type-label" className="text-[13px] font-semibold text-subtle">Type</span>
          <Segmented
            labelledBy="cat-type-label"
            value={type}
            // A parent of another type can't hold it.
            onChange={(t) => { setType(t); setParentId(''); }}
            options={TYPES}
            className="self-start"
          />
        </div>
        <Field id="cat-inside" label="Inside" optional>
          <select id="cat-inside" className={FIELD} value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">Top level</option>
            {inside.map((c) => <option key={c.id} value={c.id}>{getCategoryLabel(c, categories)}</option>)}
          </select>
        </Field>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[13px] font-semibold text-subtle">Colour</legend>
        <div className="flex flex-wrap gap-2.5">
          {COLOR_PRESETS.map(({ hex, name: label }) => {
            const on = color === hex;
            return (
              <button
                key={hex}
                type="button"
                aria-label={label}
                aria-pressed={on}
                onClick={() => setColor(on ? undefined : hex)}
                className={cn('h-11 w-11 rounded-full border-2 transition-transform', on ? 'scale-105 border-foreground ring-2 ring-inset ring-background' : 'border-transparent')}
                style={{ backgroundColor: hex }}
              />
            );
          })}
        </div>
      </fieldset>

      {rules && (
        <div className="flex flex-col gap-3 border-t border-border pt-5">
          <p className="text-sm font-semibold">Auto-categorise <span className="font-normal text-muted-foreground">(optional)</span></p>
          <Field id="cat-keyword" label="When payee contains" hint="Your own imports land here. Each member keeps their own rules" error={shown('keyword')} className="sm:max-w-[50%]">
            <input id="cat-keyword" className={FIELD} placeholder="e.g. SCHOOL FEES" value={keyword} onChange={(e) => setKeyword(e.target.value)} {...err('keyword')} />
          </Field>
        </div>
      )}

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
