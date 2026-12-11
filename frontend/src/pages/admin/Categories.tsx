import { useState, useEffect, useMemo, useRef, useId } from 'react';
import type { JSX, ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Tag, Plus, MoreHorizontal, Lock, ChevronRight, Search, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { CategoryIcon } from '@/components/shared/CategoryIcon';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { SectionCard } from '@/components/investments/parts';
import {
  CategoryRulesManager,
  StagedCategoryRules,
  errorMessage,
  postCategoryRule,
  useCategoryRules,
  type RuleDraft,
} from '@/components/categories/CategoryRulesManager';
import { LearnedCategories } from '@/components/categories/LearnedCategories';
import {
  getCategoryLabel,
  getCategoryPath,
  isCategoryDescendant,
  sortCategoriesByNameAsc,
} from '@/lib/categoryUtils';
import { invalidateFinancialReports } from '@/lib/queryInvalidation';

// ── Types ─────────────────────────────────────────────────────────────────────

type CategoryType = 'INCOME' | 'EXPENSE' | 'ASSET' | 'LIABILITY';

interface Category {
  id: string;
  name: string;
  type: CategoryType;
  icon?: string | null;
  color?: string | null;
  parentId?: string | null;
  parent?: Category | null;
  _count?: { children: number };
  isDefault: boolean;
  userId: string | null;
  /** Family-wide usage. `direct` is what is filed against this category itself;
   *  `rollup` includes every descendant, so a category used purely as a grouping does
   *  not read as dead. Totals cover EXPENSE transactions only, and all time: the API
   *  has no per-year count, so the rows say "transactions", not "this FY". */
  usage?: {
    directCount: number;
    directTotal: number;
    rollupCount: number;
    rollupTotal: number;
    lastUsed: string | null;
  };
}

// ── Validation ────────────────────────────────────────────────────────────────

const categorySchema = z.object({
  name: z.string().min(1, 'Name is required').max(50, 'Maximum 50 characters'),
  type: z.enum(['INCOME', 'EXPENSE', 'ASSET', 'LIABILITY'], { required_error: 'Type is required' }),
  icon: z.string().trim().max(30, 'Maximum 30 characters').optional(),
  parentId: z.string().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Enter a valid hex color (e.g. #22c55e)')
    .optional()
    .or(z.literal('')),
});

type CategoryForm = z.infer<typeof categorySchema>;

const editCategorySchema = categorySchema.extend({
  type: categorySchema.shape.type.optional(),
});
type EditCategoryForm = z.infer<typeof editCategorySchema>;

// ── Data hook ─────────────────────────────────────────────────────────────────

function useCategories() {
  return useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: Category[] }>('/categories').then((r) => r.data.data),
  });
}

// ── Preset colours ────────────────────────────────────────────────────────────

/** Named, so each swatch button has something to say to a screen reader. */
const COLOR_PRESETS: ReadonlyArray<{ hex: string; name: string }> = [
  { hex: '#3b82f6', name: 'Blue' },
  { hex: '#22c55e', name: 'Green' },
  { hex: '#f97316', name: 'Orange' },
  { hex: '#ef4444', name: 'Red' },
  { hex: '#ec4899', name: 'Pink' },
  { hex: '#14b8a6', name: 'Teal' },
  { hex: '#8b5cf6', name: 'Violet' },
  { hex: '#f59e0b', name: 'Amber' },
  { hex: '#10b981', name: 'Emerald' },
  { hex: '#64748b', name: 'Slate' },
];

const EMOJI_PRESETS = [
  '🍽️', '🥦', '🛒', '🍕', '💊', '🏥', '📺', '💇', '🏠',
  '🚗', '💡', '🎓', '🎬', '✈️', '💼', '💰', '📈', '🏦',
  '🧾', '🎁', '🛡️', '📱', '👕', '💳',
];

type CategoryPayload = {
  name?: string;
  type?: CategoryType;
  icon?: string | null;
  parentId?: string | null;
  color?: string;
};

function buildCategoryPayload(data: CategoryForm | EditCategoryForm): CategoryPayload {
  const payload: CategoryPayload = { ...data };
  if ('icon' in payload) {
    payload.icon = payload.icon?.trim() ? payload.icon.trim() : null;
  }
  if ('color' in payload && !payload.color?.trim()) {
    delete payload.color;
  }
  if ('parentId' in payload) {
    payload.parentId = payload.parentId?.trim() ? payload.parentId : null;
  }
  return payload;
}

// ── Toolbar filter ────────────────────────────────────────────────────────────

/** The mock's "Type" filter. Assets and liabilities are hidden by default, as in the
 *  mock, but stay one choice away so nothing becomes unreachable. */
const TYPE_FILTERS = {
  everyday: { label: 'Expense and income', types: ['EXPENSE', 'INCOME'] },
  EXPENSE: { label: 'Expense', types: ['EXPENSE'] },
  INCOME: { label: 'Income', types: ['INCOME'] },
  holdings: { label: 'Assets and liabilities', types: ['ASSET', 'LIABILITY'] },
  all: { label: 'Everything', types: ['EXPENSE', 'INCOME', 'ASSET', 'LIABILITY'] },
} as const satisfies Record<string, { label: string; types: readonly CategoryType[] }>;
type TypeFilter = keyof typeof TYPE_FILTERS;
const DEFAULT_TYPE_FILTER: TypeFilter = 'everyday';

const CHIP_GROUPS: ReadonlyArray<{ type: Exclude<CategoryType, 'EXPENSE'>; title: string; dot: string; chip: string }> = [
  { type: 'INCOME', title: 'Income', dot: 'bg-success', chip: 'bg-success/[0.12] text-success-ink' },
  { type: 'ASSET', title: 'Assets', dot: 'bg-info', chip: 'bg-info/[0.12] text-info-ink' },
  { type: 'LIABILITY', title: 'Liabilities', dot: 'bg-caution', chip: 'bg-caution/[0.12] text-caution-ink' },
];

// ── Main component ────────────────────────────────────────────────────────────

/**
 * Family settings › Categories, laid out like the reskin: a filter bar, a banner, the
 * spending tree on the left with income (and, on request, asset/liability) chips under
 * it, and an edit panel on the right. Merge, delete-with-reassign and the per-user rules
 * are all kept; the mock's "Family budget per month" is not, since budgets are per member.
 */
export default function CategoriesPage() {
  const qc = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteCat, setDeleteCat] = useState<Category | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [mergeCat, setMergeCat] = useState<Category | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [reassignToId, setReassignToId] = useState('');
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(DEFAULT_TYPE_FILTER);
  const editPanelRef = useRef<HTMLElement>(null);
  const ids = useId();

  const { data: categories = [], isLoading, isError } = useCategories();
  // The signed-in user's rules — the same ['category-rules'] cache the dedicated section
  // and the edit panel read, so a staged rule is checked against exactly what they show.
  const { data: myRules = [], isLoading: myRulesLoading, isError: myRulesError } = useCategoryRules();
  // Rules for a category that doesn't exist yet (Add dialog) — saved once it's created.
  const [stagedRules, setStagedRules] = useState<RuleDraft[]>([]);

  // Looked up by id on every render, so the panel never edits a stale copy and closes
  // by itself once the category is merged or deleted away.
  // `justCreated` covers the gap between creating a category and the refetch that lists it.
  const [justCreated, setJustCreated] = useState<Category | null>(null);
  const editCat = selectedId
    ? categories.find((c) => c.id === selectedId) ?? (justCreated?.id === selectedId ? justCreated : null)
    : null;

  // Close menu on Escape
  useEffect(() => {
    if (!activeMenu) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setActiveMenu(null);
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [activeMenu]);

  // ── Add form ───────────────────────────────────────────────────────────────
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<CategoryForm>({
    resolver: zodResolver(categorySchema),
    // No colour preselected. The form used to default to the first preset, which meant
    // every new category was created green: the backend applies its own styling only when
    // no colour is sent, so a preselected swatch silently overrode it every time.
    defaultValues: { type: 'EXPENSE', color: '', parentId: '' },
  });

  // ── Edit form ──────────────────────────────────────────────────────────────
  const {
    register: editRegister,
    handleSubmit: editHandleSubmit,
    reset: editReset,
    watch: editWatch,
    setValue: editSetValue,
    formState: { errors: editErrors },
  } = useForm<EditCategoryForm>({ resolver: zodResolver(editCategorySchema) });

  // ── Mutations ──────────────────────────────────────────────────────────────
  const [addError, setAddError] = useState<string | null>(null);
  const invalidateCategoryData = () => {
    qc.invalidateQueries({ queryKey: ['categories'] });
    qc.invalidateQueries({ queryKey: ['categories', 'all'] });
    qc.invalidateQueries({ queryKey: ['transactions'] });
    qc.invalidateQueries({ queryKey: ['category-rules'] });
    qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
    // A merge or delete moves transactions to another category, so the spending reports move too.
    invalidateFinancialReports(qc);
  };

  // Creates the category, then its staged rules. One mutation, so the dialog stays busy (and
  // the staged list locked) until the last rule is saved. Staged rules were checked against
  // the server's rules, so a rule failing here is rare — a race, a network error, a duplicate
  // staged before the saved rules loaded, or regex syntax the browser accepts but the
  // backend's older Node rejects. The category then already exists, so the user is taken to
  // its edit panel, told which rules didn't save.
  const addMutation = useMutation({
    mutationFn: async (data: CategoryForm) => {
      const res = await api.post<{ data: Category }>('/categories', buildCategoryPayload(data));
      const category = res.data.data;
      const failures: Array<{ pattern: string; message: string }> = [];
      // Gated on the submitted type — the same condition that shows or hides the rules
      // section (and its "won't be saved" note) in the dialog.
      if (isRuleCategoryType(data.type)) {
        // One at a time, in order: regex rules are evaluated oldest-first.
        for (const rule of stagedRules) {
          try {
            await postCategoryRule({ ...rule, categoryId: category.id });
          } catch (err) {
            failures.push({ pattern: rule.pattern, message: errorMessage(err, 'Could not save rule') });
          }
        }
      }
      return { category, failures };
    },
    onSuccess: ({ category, failures }) => {
      invalidateCategoryData();
      setShowAdd(false);
      reset();
      setAddError(null);
      setStagedRules([]);
      // Show where it landed: a new sub-category's parent opens.
      if (category.parentId) setExpanded((prev) => new Set(prev).add(category.parentId!));
      if (failures.length > 0) {
        setJustCreated(category);
        openEdit(category);
        // After openEdit, which clears editError.
        setEditError(
          `Category created, but ${failures.length} rule${failures.length === 1 ? '' : 's'} could not be saved: `
          + failures.map((f) => `"${f.pattern}" (${f.message})`).join('; '),
        );
      }
    },
    onError: (err: any) => {
      setAddError(err?.response?.data?.message ?? 'Failed to create category');
    },
  });

  const [editError, setEditError] = useState<string | null>(null);
  const [editSaved, setEditSaved] = useState(false);
  const editMutation = useMutation({
    mutationFn: ({ id, ...data }: EditCategoryForm & { id: string }) =>
      api.put(`/categories/${id}`, buildCategoryPayload(data)),
    onSuccess: () => {
      // The panel stays on the category, so say it worked rather than closing.
      invalidateCategoryData();
      setEditError(null);
      setEditSaved(true);
    },
    onError: (err: any) => {
      setEditError(err?.response?.data?.message ?? 'Failed to update category');
    },
  });

  const mergeMutation = useMutation({
    mutationFn: ({ id, targetId }: { id: string; targetId: string }) =>
      api.post(`/categories/${id}/merge`, { targetId }),
    onSuccess: () => {
      // Transactions, budgets and auto-categorization rules all move to the target, so
      // everything delete invalidates is stale here too.
      invalidateCategoryData();
      setMergeCat(null); setMergeTargetId(''); setMergeError(null);
    },
    onError: (err: any) => setMergeError(err?.response?.data?.message ?? 'Merge failed'),
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reassignTo }: { id: string; reassignTo?: string }) =>
      api.delete(`/categories/${id}`, { params: reassignTo ? { reassignTo } : {} }),
    onSuccess: () => {
      invalidateCategoryData();
      setDeleteCat(null);
      setDeleteError(null);
      setReassignToId('');
    },
    onError: (err: any) => {
      setDeleteError(err?.response?.data?.message ?? 'Failed to delete category');
    },
  });

  // ── Helpers ────────────────────────────────────────────────────────────────
  const openAdd = (parent?: Category) => {
    setAddError(null);
    reset({ type: parent?.type ?? 'EXPENSE', color: '', parentId: parent?.id ?? '', name: '', icon: '' });
    setStagedRules([]);
    setShowAdd(true);
    setActiveMenu(null);
  };

  const openEdit = (cat: Category) => {
    setEditError(null);
    setEditSaved(false);
    editReset({
      name: cat.name,
      type: cat.type,
      parentId: cat.parentId ?? '',
      icon: cat.icon ?? '',
      color: cat.color ?? '',
    });
    setSelectedId(cat.id);
    setActiveMenu(null);
    // On a phone the panel sits below the list; bring it into view.
    requestAnimationFrame(() => editPanelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }));
  };

  const openMerge = (cat: Category) => {
    setMergeError(null);
    setMergeTargetId('');
    setMergeCat(cat);
    setActiveMenu(null);
  };

  const openDelete = (cat: Category) => {
    if (cat.isDefault) return; // should never happen — UI hides Delete for defaults
    setDeleteError(null);
    setDeleteCat(cat);
    setActiveMenu(null);
  };

  const toggleExpanded = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // ── Filtering ──────────────────────────────────────────────────────────────
  const needle = query.trim().toLowerCase();
  const visibleTypes: readonly CategoryType[] = TYPE_FILTERS[typeFilter].types;
  const filtersActive = needle !== '' || typeFilter !== DEFAULT_TYPE_FILTER;

  const childrenOf = useMemo(() => {
    const map = new Map<string | null, Category[]>();
    for (const c of sortCategoriesByNameAsc(categories)) {
      const key = c.parentId ?? null;
      map.set(key, [...(map.get(key) ?? []), c]);
    }
    return map;
  }, [categories]);

  // A search keeps a parent whose name or any descendant's name matches, so a hit on
  // "Netflix" still shows it under Subscriptions.
  const matches = useMemo(() => {
    const hit = new Set<string>();
    if (!needle) return hit;
    const visit = (c: Category): boolean => {
      const kids = (childrenOf.get(c.id) ?? []).map(visit);
      const self = c.name.toLowerCase().includes(needle);
      if (self || kids.some(Boolean)) hit.add(c.id);
      return self || kids.some(Boolean);
    };
    (childrenOf.get(null) ?? []).forEach(visit);
    return hit;
  }, [childrenOf, needle]);
  const shown = (c: Category) => !needle || matches.has(c.id);

  const spendingRoots = (childrenOf.get(null) ?? []).filter((c) => c.type === 'EXPENSE' && shown(c));
  const hiddenHoldings = categories.filter((c) => (c.type === 'ASSET' || c.type === 'LIABILITY')).length;

  const clearFilters = () => { setQuery(''); setTypeFilter(DEFAULT_TYPE_FILTER); };

  // ── Edit panel derived values ──────────────────────────────────────────────
  const addColor = watch('color');
  const editColor = editWatch('color');
  const addIcon = watch('icon');
  const editIcon = editWatch('icon');
  const addType = watch('type');
  const addParentId = watch('parentId');
  const addParent = addParentId ? categories.find((c) => c.id === addParentId) : undefined;
  const editType = editWatch('type') ?? editCat?.type;
  const addParentOptions = sortCategoriesByNameAsc(categories.filter((c) => c.type === addType));
  const editParentOptions = sortCategoriesByNameAsc(categories.filter((c) => (
    c.type === editType
    && c.id !== editCat?.id
    && (!editCat || !isCategoryDescendant(c, editCat.id, categories))
  )));

  const rowProps = {
    activeMenu, setActiveMenu, selectedId,
    onEdit: openEdit, onDelete: openDelete, onMerge: openMerge,
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-5">
      {/* Filter bar */}
      <div data-card="" className="flex flex-col gap-2 rounded-3xl border border-border bg-card p-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Search categories"
            placeholder="Search categories"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-11 rounded-xl pl-10"
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="flex h-11 flex-1 items-center gap-2 rounded-xl border border-input bg-background pl-3.5 text-sm sm:flex-none">
            <span className="text-muted-foreground">Type</span>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
              className="h-full min-w-0 flex-1 rounded-r-xl bg-transparent pr-3 font-semibold focus:outline-none"
            >
              {(Object.keys(TYPE_FILTERS) as TypeFilter[]).map((k) => (
                <option key={k} value={k}>{TYPE_FILTERS[k].label}</option>
              ))}
            </select>
          </label>
          <Button variant="ghost" className="h-11 text-primary" onClick={clearFilters} disabled={!filtersActive}>
            Clear
          </Button>
        </div>
      </div>

      {/* Banner. Honest about who may edit: the category routes have no admin guard. */}
      <div className="flex gap-3 rounded-2xl bg-info/[0.10] px-5 py-4 text-sm text-foreground/90">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-info-ink" aria-hidden="true" />
        <p>
          <span className="font-semibold">One category list for the whole family.</span>{' '}
          Everyone in the family files transactions under these{' '}
          {isLoading ? '' : `${categories.length} `}categories, so totals and budgets add up across
          members. Any member can add, rename, recolour, merge or delete them.
        </p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          Loading categories…
        </div>
      ) : isError ? (
        <div className="flex items-center justify-center py-16 text-destructive text-sm">
          Failed to load categories. Please refresh the page.
        </div>
      ) : (
        <>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-5">
              <SectionCard
                title="Spending categories · whole family"
                titleId={`${ids}-spending`}
                aside={(
                  <Button variant="outline" className="h-10 rounded-xl" onClick={() => openAdd()}>
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> New category
                  </Button>
                )}
              >
                {!visibleTypes.includes('EXPENSE') ? (
                  <p className="mt-4 text-sm text-muted-foreground">
                    Spending categories are hidden by the Type filter.
                  </p>
                ) : spendingRoots.length === 0 ? (
                  <p className="mt-4 rounded-xl border border-dashed py-6 text-center text-sm text-muted-foreground">
                    {needle ? `No spending categories match “${query.trim()}”.` : 'No expense categories yet. Add one above.'}
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-border" aria-label="Spending categories">
                    {spendingRoots.map((cat) => {
                      // Searching opens every parent with a hit so the hit is visible.
                      const isOpen = expanded.has(cat.id) || (needle !== '' && (childrenOf.get(cat.id) ?? []).some(shown));
                      return (
                        <SpendingRow
                          key={cat.id}
                          cat={cat}
                          open={isOpen}
                          onToggle={() => toggleExpanded(cat.id)}
                          childrenOf={childrenOf}
                          shown={shown}
                          onAddChild={() => openAdd(cat)}
                          {...rowProps}
                        />
                      );
                    })}
                  </ul>
                )}

                {CHIP_GROUPS.filter((g) => visibleTypes.includes(g.type)).map((g) => {
                  const list = sortCategoriesByNameAsc(categories.filter((c) => c.type === g.type && shown(c)));
                  return (
                    <div key={g.type} className="mt-6">
                      <h3 className="eyebrow">{g.title}</h3>
                      {list.length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">
                          {needle ? `No ${g.title.toLowerCase()} categories match.` : `No ${g.title.toLowerCase()} categories yet.`}
                        </p>
                      ) : (
                        <ul className="mt-2 flex flex-wrap gap-2" aria-label={`${g.title} categories`}>
                          {list.map((c) => (
                            <li key={c.id}>
                              <button
                                type="button"
                                onClick={() => openEdit(c)}
                                aria-pressed={selectedId === c.id}
                                className={cn(
                                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-shadow',
                                  g.chip,
                                  selectedId === c.id && 'ring-2 ring-ring ring-offset-1 ring-offset-card',
                                )}
                              >
                                <span className={cn('h-1.5 w-1.5 rounded-full', g.dot)} aria-hidden="true" />
                                {getCategoryLabel(c, categories)}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}

                {typeFilter === DEFAULT_TYPE_FILTER && hiddenHoldings > 0 && (
                  <p className="mt-5 text-xs text-muted-foreground">
                    {hiddenHoldings} asset and liability categor{hiddenHoldings === 1 ? 'y is' : 'ies are'} hidden.{' '}
                    <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setTypeFilter('all')}>
                      Show everything
                    </button>
                  </p>
                )}
              </SectionCard>
            </div>

            {/* ── Edit panel ─────────────────────────────────────────────────── */}
            <section
              ref={editPanelRef}
              data-card=""
              aria-labelledby={`${ids}-edit`}
              className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7 lg:sticky lg:top-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id={`${ids}-edit`} className="eyebrow">
                  {editCat ? `Edit · ${editCat.name}` : 'Edit'}
                </h2>
                {editCat && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" /> Family-wide
                  </span>
                )}
              </div>

              {!editCat ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  Choose a category to rename it, move it, recolour it or set its rules.
                </p>
              ) : (
                <>
                  <form
                    id="edit-category-form"
                    onSubmit={editHandleSubmit((data) => editMutation.mutate({ ...data, id: editCat.id }))}
                    onChange={() => setEditSaved(false)}
                    className="mt-5 space-y-5"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-name" required>Name</Label>
                      <Input id="edit-name" className="h-11 rounded-xl" {...editRegister('name')} />
                      {editErrors.name && <p className="text-xs text-destructive">{editErrors.name.message}</p>}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="edit-parent">Parent</Label>
                      <select
                        id="edit-parent"
                        {...editRegister('parentId')}
                        className="h-11 w-full rounded-xl border bg-background px-3 text-sm"
                      >
                        <option value="">None (top level)</option>
                        {editParentOptions.map((c) => (
                          <option key={c.id} value={c.id}>{getCategoryLabel(c, categories)}</option>
                        ))}
                      </select>
                      {editErrors.parentId && <p className="text-xs text-destructive">{editErrors.parentId.message}</p>}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="edit-type" required>Type</Label>
                      <select
                        id="edit-type"
                        {...editRegister('type', { disabled: editCat.isDefault })}
                        disabled={editCat.isDefault}
                        className="h-11 w-full rounded-xl border bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <option value="EXPENSE">Expense</option>
                        <option value="INCOME">Income</option>
                        <option value="ASSET">Asset</option>
                        <option value="LIABILITY">Liability</option>
                      </select>
                      {editCat.isDefault && (
                        <p className="text-xs text-muted-foreground">Type cannot be changed for default categories.</p>
                      )}
                    </div>

                    <ColourField
                      legend="Colour"
                      value={editColor}
                      onPick={(c) => { editSetValue('color', c, { shouldDirty: true }); setEditSaved(false); }}
                      input={<Input aria-label="Custom colour (hex)" className="w-28 font-mono text-xs" placeholder="#22c55e" {...editRegister('color')} />}
                      error={editErrors.color?.message}
                    />

                    <div className="space-y-1.5">
                      <Label htmlFor="edit-icon">Icon (emoji, optional)</Label>
                      <div className="flex items-center gap-2">
                        <Input id="edit-icon" maxLength={30} className="h-11 rounded-xl" {...editRegister('icon')} />
                        <IconPreview icon={editIcon} />
                      </div>
                      <EmojiPicker
                        selected={editIcon}
                        onSelect={(emoji) => { editSetValue('icon', emoji, { shouldDirty: true, shouldValidate: true }); setEditSaved(false); }}
                        onClear={() => editSetValue('icon', '', { shouldDirty: true, shouldValidate: true })}
                      />
                      {editErrors.icon && <p className="text-xs text-destructive">{editErrors.icon.message}</p>}
                    </div>
                  </form>

                  {/* Outside the <form>: rule changes save immediately and must not submit it. */}
                  {isRuleCategoryType(editCat.type) && (
                    <RulesSection note="Changes are saved right away.">
                      <CategoryRulesManager categories={categories} categoryId={editCat.id} />
                      {/* Only your own rules are known here; other blockers (transactions, budgets,
                          other members' rules) surface as the server's message on save. */}
                      {editType !== editCat.type && myRules.some((r) => r.categoryId === editCat.id) && (
                        <p className="text-xs text-caution-ink">
                          A category with auto-categorization rules can&apos;t change type — remove its rules first.
                        </p>
                      )}
                    </RulesSection>
                  )}

                  {editError && <p className="mt-4 text-xs text-destructive">{editError}</p>}
                  {editSaved && !editError && <p className="mt-4 text-xs text-success-ink" role="status">Saved.</p>}

                  {/* No "Archive": categories can't be archived. Merge and delete (with
                      somewhere for its transactions to go) are what the backend offers. */}
                  <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-5">
                    {!editCat.isDefault && (
                      <>
                        <Button type="button" variant="outline" className="h-11 rounded-xl text-danger-ink" onClick={() => openDelete(editCat)}>
                          Delete
                        </Button>
                        <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => openMerge(editCat)}>
                          Merge into…
                        </Button>
                      </>
                    )}
                    <div className="ml-auto flex gap-2">
                      <Button type="button" variant="ghost" className="h-11 rounded-xl" onClick={() => setSelectedId(null)}>
                        Close
                      </Button>
                      <Button type="submit" form="edit-category-form" className="h-11 rounded-xl px-6" disabled={editMutation.isPending}>
                        {editMutation.isPending ? 'Saving…' : 'Save'}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </section>
          </div>

          {/* Rules are per-user (unlike the family-shared categories above), so this
              always manages the signed-in user's own rules. */}
          <section className="space-y-3">
            <div>
              <h2 className="text-lg font-semibold">Auto-categorization rules</h2>
              <p className="text-muted-foreground text-sm">
                Your personal rules for assigning a category to new transactions from their description.
              </p>
            </div>
            <div data-card="" className="rounded-3xl border border-border bg-card p-5">
              <CategoryRulesManager categories={categories} />
            </div>
          </section>
          <section id="learned" className="space-y-3">
            <div>
              <h2 className="text-lg font-semibold">Learned from your history</h2>
              <p className="text-muted-foreground text-sm">
                Merchants you have categorized before, and where their imported transactions go.
              </p>
            </div>
            <div data-card="" className="rounded-3xl border border-border bg-card p-5">
              <LearnedCategories />
            </div>
          </section>
        </>
      )}

      {/* Outside-click backdrop for action menu */}
      {activeMenu && (
        <div className="fixed inset-0 z-[1]" onClick={() => setActiveMenu(null)} />
      )}

      {/* ── Add modal ────────────────────────────────────────────────────────── */}
      {showAdd && (
        <Modal titleId={`${ids}-add`} wide>
          <h2 id={`${ids}-add`} className="text-lg font-semibold">
            {addParent ? `New sub-category of ${addParent.name}` : 'New category'}
          </h2>
          <form
            id="add-category-form"
            onSubmit={handleSubmit((data) => addMutation.mutate(data))}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="add-name" required>Name</Label>
              <Input id="add-name" placeholder="e.g. Groceries" {...register('name')} />
              {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="add-type" required>Type</Label>
              <select
                id="add-type"
                {...register('type')}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="EXPENSE">Expense</option>
                <option value="INCOME">Income</option>
                <option value="ASSET">Asset</option>
                <option value="LIABILITY">Liability</option>
              </select>
              {errors.type && <p className="text-xs text-destructive">{errors.type.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="add-parent">Parent category (optional)</Label>
              <select
                id="add-parent"
                {...register('parentId')}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="">None (top level)</option>
                {addParentOptions.map((c) => (
                  <option key={c.id} value={c.id}>{getCategoryLabel(c, categories)}</option>
                ))}
              </select>
              {errors.parentId && <p className="text-xs text-destructive">{errors.parentId.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="add-icon">Icon (emoji, optional)</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="add-icon"
                  placeholder="e.g. 🛒"
                  maxLength={30}
                  {...register('icon')}
                />
                <IconPreview icon={addIcon} />
              </div>
              <EmojiPicker
                selected={addIcon}
                onSelect={(emoji) => setValue('icon', emoji, { shouldDirty: true, shouldValidate: true })}
                onClear={() => setValue('icon', '', { shouldDirty: true, shouldValidate: true })}
              />
              {errors.icon && <p className="text-xs text-destructive">{errors.icon.message}</p>}
            </div>

            <ColourField
              legend="Colour (optional)"
              value={addColor}
              onPick={(c) => setValue('color', c)}
              input={<Input aria-label="Custom colour (hex)" className="w-28 font-mono text-xs" placeholder="#22c55e" {...register('color')} />}
              error={errors.color?.message}
            />
          </form>

          {/* Outside the <form>: nothing in the rules editor may submit the category. */}
          {isRuleCategoryType(addType) ? (
            <RulesSection>
              <StagedCategoryRules
                value={stagedRules}
                onChange={setStagedRules}
                existingRules={myRules}
                rulesUnavailable={myRulesLoading || myRulesError}
                disabled={addMutation.isPending}
              />
            </RulesSection>
          ) : stagedRules.length > 0 && (
            <p className="text-xs text-caution-ink">
              {stagedRules.length} staged rule{stagedRules.length === 1 ? '' : 's'} won&apos;t be saved — rules can only
              assign income or expense categories.
            </p>
          )}

          {addError && <p className="text-xs text-destructive">{addError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              // Not while saving: the category and its rules would still be created.
              disabled={addMutation.isPending}
              onClick={() => { setShowAdd(false); setAddError(null); setStagedRules([]); }}
            >
              Cancel
            </Button>
            <Button type="submit" form="add-category-form" disabled={addMutation.isPending}>
              {addMutation.isPending ? 'Saving…' : 'Add category'}
            </Button>
          </div>
        </Modal>
      )}

      {/* ── Merge modal ──────────────────────────────────────────────────────── */}
      {mergeCat && (
        <Modal titleId={`${ids}-merge`}>
          <h2 id={`${ids}-merge`} className="text-lg font-semibold">Merge Category</h2>
          <p className="text-sm text-muted-foreground">
            Move everything from{' '}
            <span className="font-medium text-foreground">
              {mergeCat.icon} {getCategoryPath(mergeCat, categories)}
            </span>{' '}
            into another category, then delete it. This is how you get rid of duplicates
            like “Groceries” and “Grocery” without re-filing every transaction by hand.
          </p>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="merge-target">Merge into</label>
            <select
              id="merge-target"
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              className="w-full h-10 rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Select a category…</option>
              {categories
                .filter((c) => c.id !== mergeCat.id && c.type === mergeCat.type)
                .map((c) => (
                  <option key={c.id} value={c.id}>{getCategoryPath(c, categories)}</option>
                ))}
            </select>
          </div>

          {/* State exactly what moves, before it moves. A merge cannot be undone. */}
          <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground space-y-1">
            <p className="font-medium text-foreground">This will move:</p>
            <p>{mergeCat.usage?.directCount ?? 0} transaction{(mergeCat.usage?.directCount ?? 0) === 1 ? '' : 's'}</p>
            {(mergeCat._count?.children ?? 0) > 0 && (
              <p>
                {mergeCat._count!.children} sub-categor
                {mergeCat._count!.children === 1 ? 'y' : 'ies'}, which become sub-categories of the target
              </p>
            )}
            <p>any budgets and rules pointing at it</p>
            <p className="text-destructive">This cannot be undone.</p>
          </div>

          {mergeError && (
            <p className="text-xs text-destructive rounded-md bg-destructive/10 px-3 py-2">
              {mergeError}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setMergeCat(null); setMergeError(null); }}>
              Cancel
            </Button>
            <Button
              onClick={() => mergeMutation.mutate({ id: mergeCat.id, targetId: mergeTargetId })}
              disabled={!mergeTargetId || mergeMutation.isPending}
            >
              {mergeMutation.isPending ? 'Merging…' : 'Merge'}
            </Button>
          </div>
        </Modal>
      )}

      {/* ── Delete confirmation modal ─────────────────────────────────────────── */}
      {deleteCat && (
        <Modal titleId={`${ids}-delete`}>
          <h2 id={`${ids}-delete`} className="text-lg font-semibold">Delete Category</h2>
          <p className="text-sm text-muted-foreground">
            Delete{' '}
            <span className="font-medium text-foreground">
              {deleteCat.icon} {getCategoryPath(deleteCat, categories)}
            </span>?
          </p>

          {/* The old dialog said transactions "will become uncategorized" and meant it:
              the FK is SET NULL and nothing checked. Offer somewhere for them to go
              instead of quietly losing the filing. */}
          {(deleteCat.usage?.directCount ?? 0) > 0 ? (
            <div className="space-y-2">
              <p className="text-sm">
                {deleteCat.usage!.directCount} transaction
                {deleteCat.usage!.directCount === 1 ? '' : 's'} use this category. Move
                {deleteCat.usage!.directCount === 1 ? ' it' : ' them'} to:
              </p>
              <select
                value={reassignToId}
                onChange={(e) => setReassignToId(e.target.value)}
                className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                aria-label="Move transactions to"
              >
                <option value="">Select a category…</option>
                {categories
                  .filter((c) => c.id !== deleteCat.id && c.type === deleteCat.type)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{getCategoryPath(c, categories)}</option>
                  ))}
              </select>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No transactions are filed under it. Any auto-categorization rules that assign it
              (yours or other family members&apos;) will be deleted too.
            </p>
          )}

          {deleteError && (
            <p className="text-xs text-destructive rounded-md bg-destructive/10 px-3 py-2">
              {deleteError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => { setDeleteCat(null); setDeleteError(null); setReassignToId(''); }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteMutation.mutate({
                id: deleteCat.id,
                reassignTo: reassignToId || undefined,
              })}
              disabled={
                deleteMutation.isPending
                || ((deleteCat.usage?.directCount ?? 0) > 0 && !reassignToId)
              }
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ── Small pieces ──────────────────────────────────────────────────────────────

function Modal({ titleId, wide = false, children }: { titleId: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'bg-background rounded-xl shadow-xl w-full max-h-[90vh] overflow-y-auto p-6',
          wide ? 'max-w-md space-y-5' : 'max-w-sm space-y-4',
        )}
      >
        {children}
      </div>
    </div>
  );
}

function ColourField({ legend, value, onPick, input, error }: {
  legend: string;
  value?: string;
  onPick: (hex: string) => void;
  /** The free-text hex input, registered by the caller's form. */
  input: ReactNode;
  error?: string;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {COLOR_PRESETS.map(({ hex, name }) => {
          const on = value?.toLowerCase() === hex;
          return (
            <button
              key={hex}
              type="button"
              aria-label={name}
              aria-pressed={on}
              onClick={() => onPick(hex)}
              className={cn(
                'h-9 w-9 rounded-full border-2 transition-transform',
                on ? 'scale-105 border-foreground ring-2 ring-background ring-inset' : 'border-transparent',
              )}
              style={{ backgroundColor: hex }}
            />
          );
        })}
        {input}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}

function IconPreview({ icon }: { icon?: string | null }) {
  const value = icon?.trim();

  return (
    <div
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/30 text-lg"
      aria-hidden="true"
    >
      {value ? <span>{value}</span> : <Tag className="h-4 w-4 text-muted-foreground" />}
    </div>
  );
}

interface EmojiPickerProps {
  selected?: string | null;
  onSelect: (emoji: string) => void;
  onClear: () => void;
}

function EmojiPicker({ selected, onSelect, onClear }: EmojiPickerProps) {
  const selectedEmoji = selected?.trim();

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      {EMOJI_PRESETS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          title={`Use ${emoji}`}
          aria-label={`Use ${emoji} emoji`}
          aria-pressed={selectedEmoji === emoji}
          onClick={() => onSelect(emoji)}
          className={cn(
            'flex h-8 w-8 items-center justify-center rounded-md border text-base transition-colors hover:bg-muted',
            selectedEmoji === emoji ? 'border-primary bg-primary/10' : 'border-input bg-background',
          )}
        >
          {emoji}
        </button>
      ))}
      {selectedEmoji && (
        <Button type="button" variant="ghost" size="sm" onClick={onClear}>
          Clear icon
        </Button>
      )}
    </div>
  );
}

// ── Spending tree ─────────────────────────────────────────────────────────────

interface RowActions {
  activeMenu: string | null;
  setActiveMenu: (id: string | null) => void;
  selectedId: string | null;
  onEdit: (c: Category) => void;
  onDelete: (c: Category) => void;
  onMerge: (c: Category) => void;
}

function usageLine(cat: Category): string | null {
  const u = cat.usage;
  if (!u) return null;
  return `${u.rollupCount} transaction${u.rollupCount === 1 ? '' : 's'}`;
}

/**
 * A top-level spending category. Its sub-categories open beneath it with an "Add
 * sub-category" at the end, as in the mock. Clicking the name edits it on the right.
 */
function SpendingRow({
  cat, open, onToggle, childrenOf, shown, onAddChild, ...actions
}: RowActions & {
  cat: Category;
  open: boolean;
  onToggle: () => void;
  childrenOf: Map<string | null, Category[]>;
  shown: (c: Category) => boolean;
  onAddChild: () => void;
}) {
  const kids = (childrenOf.get(cat.id) ?? []).filter(shown);
  const allKids = childrenOf.get(cat.id) ?? [];
  const usage = cat.usage;
  // Dead means nothing filed against it OR anything under it — a grouping parent is not
  // dead just because it has no transactions of its own.
  const isUnused = !!usage && usage.rollupCount === 0;
  const selected = actions.selectedId === cat.id;
  const panelId = `subcats-${cat.id}`;

  return (
    <li className={cn('-mx-2 rounded-2xl px-2', (open || selected) && 'bg-primary/[0.05]')}>
      <div className="flex items-center gap-3 py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`${cat.name} sub-categories`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
        >
          <ChevronRight className={cn('h-4 w-4 transition-transform', open && 'rotate-90')} aria-hidden="true" />
        </button>

        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: cat.color ? `${cat.color}22` : 'hsl(var(--muted))' }}
          aria-hidden="true"
        >
          <CategoryIcon name={cat.name} icon={cat.icon} color={cat.color} size={18} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => actions.onEdit(cat)}
              aria-current={selected ? 'true' : undefined}
              className="truncate text-left text-sm font-semibold hover:underline"
            >
              {cat.name}
            </button>
            {cat.isDefault && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Default category" />}
          </div>
          <p className="text-xs text-muted-foreground">
            {allKids.length === 0 ? 'No sub-categories' : `${allKids.length} sub-categor${allKids.length === 1 ? 'y' : 'ies'}`}
          </p>
        </div>

        <div className="shrink-0 text-right text-xs text-muted-foreground">
          {isUnused ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">Never used</span>
          ) : usage ? (
            <>
              <p>{usageLine(cat)}</p>
              {/* A grouping parent spends nothing itself; say so rather than let the
                  rolled-up figure imply it did. */}
              {allKids.length > 0 && usage.directCount === 0 && <p>via sub-categories</p>}
            </>
          ) : null}
        </div>
        {/* Phones drop the amount column; the count beside it still says how used it is. */}
        <div className="hidden w-24 shrink-0 text-right text-sm font-semibold tabular-nums sm:block">
          {usage && usage.rollupTotal > 0 && <INRDisplay amount={usage.rollupTotal} />}
        </div>

        <ActionsMenu cat={cat} {...actions} />
      </div>

      {open && (
        <div id={panelId} className="space-y-1.5 pb-3 pl-0 sm:pl-12">
          {kids.length > 0 && (
            <ul className="space-y-1.5" aria-label={`Sub-categories of ${cat.name}`}>
              {renderBranch(cat.id, 0, childrenOf, shown, actions)}
            </ul>
          )}
          <button
            type="button"
            onClick={onAddChild}
            aria-label={`Add sub-category under ${cat.name}`}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-dashed border-border-strong px-4 text-sm font-semibold hover:bg-card"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Add sub-category
          </button>
        </div>
      )}
    </li>
  );
}

/** Sub-categories, any depth, as white pills indented by level. */
function renderBranch(
  parentId: string,
  depth: number,
  childrenOf: Map<string | null, Category[]>,
  shown: (c: Category) => boolean,
  actions: RowActions,
): JSX.Element[] {
  return (childrenOf.get(parentId) ?? []).filter(shown).flatMap((c) => {
    const u = c.usage;
    const selected = actions.selectedId === c.id;
    return [
      <li
        key={c.id}
        className={cn(
          'flex items-center gap-3 rounded-xl bg-card px-3 py-2',
          u && u.rollupCount === 0 && 'border border-dashed border-border',
          selected && 'ring-2 ring-ring',
        )}
        style={{ marginLeft: depth * 20 }}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: c.color ?? 'hsl(var(--muted-foreground))' }}
          aria-hidden="true"
        />
        <button
          type="button"
          onClick={() => actions.onEdit(c)}
          aria-current={selected ? 'true' : undefined}
          className="min-w-0 flex-1 truncate text-left text-sm hover:underline"
        >
          {c.name}
        </button>
        {c.isDefault && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Default category" />}
        <span className="shrink-0 text-xs text-muted-foreground">
          {!u ? null : u.rollupCount === 0 ? 'Never used' : (
            <>
              {usageLine(c)}
              {u.rollupTotal > 0 && <> · <INRDisplay amount={u.rollupTotal} /></>}
            </>
          )}
        </span>
        <ActionsMenu cat={c} {...actions} />
      </li>,
      ...renderBranch(c.id, depth + 1, childrenOf, shown, actions),
    ];
  });
}

function ActionsMenu({ cat, activeMenu, setActiveMenu, onEdit, onDelete, onMerge }: RowActions & { cat: Category }) {
  const open = activeMenu === cat.id;
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setActiveMenu(open ? null : cat.id)}
        className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
        aria-label={`Actions for ${cat.name}`}
        aria-haspopup="true"
        aria-expanded={open}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-40 rounded-md border bg-popover shadow-md">
          <button
            type="button"
            className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
            onClick={() => onEdit(cat)}
          >
            Edit
          </button>
          {!cat.isDefault && (
            <button
              type="button"
              className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={() => onMerge(cat)}
            >
              Merge into…
            </button>
          )}
          {!cat.isDefault && (
            <button
              type="button"
              className="block w-full px-3 py-2 text-left text-sm text-danger-ink hover:bg-muted"
              onClick={() => onDelete(cat)}
            >
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Only income/expense categories can be assigned by auto-categorization rules. */
function isRuleCategoryType(type: string | undefined): boolean {
  return type === 'INCOME' || type === 'EXPENSE';
}

function RulesSection({ note, children }: { note?: string; children: ReactNode }) {
  return (
    <div className="mt-5 space-y-2 border-t pt-5">
      <p className="text-sm font-medium">Auto-categorization rules</p>
      <p className="text-xs text-muted-foreground">
        Your personal rules — other family members don&apos;t see or use them.{note ? ` ${note}` : ''}
      </p>
      {children}
    </div>
  );
}
